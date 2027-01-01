//! One `:443` connection, start to finish.
//!
//! Read the ClientHello and take its server name. For one of the relay's
//! local hostnames, hand the connection, hello bytes first, to the relay's
//! own site, which terminates TLS. Otherwise hand rathole one end of an
//! in-process pipe as a visitor of the device's tunnel, send a PROXY header
//! and the hello bytes into the other, then copy bytes both ways between it
//! and the visitor's socket, each side's end of sending passed on to the
//! other, until both have finished. A visitor that finishes first waits for
//! the device for as long as the device keeps its side open: an idle but
//! live connection is the device's HTTP server's to close. Once the device
//! has finished, the visitor has `Limits::drain_timeout` to take the bytes
//! still buffered for it and then `Limits::close_grace` to finish sending
//! too, and then the front drops the connection. TCP keepalive on the
//! socket clears out a visitor that vanished without closing. The front
//! never decrypts a tunnel's traffic. Every step that fails logs why and
//! drops the visitor's socket, which closes it without a byte written.
//!
//! Each connection not for a local hostname is recorded in the
//! [`ConnectionOutcomes`](crate::outcomes::ConnectionOutcomes) once, where
//! its outcome is known: a refusal before routing as an
//! [`Outcome`](crate::domain::Outcome), and a routed connection as its
//! tunnel's [`TunnelOutcome`], `ok` once the PROXY header and hello are
//! written. Each refusal is also logged to the connection log, with the
//! visitor's address and what it sent or asked for (see `refusal`). A
//! connection that reaches its tunnel is not logged: its visitor's address
//! goes only into the PROXY header.

use std::net::SocketAddr;
use std::pin::Pin;
use std::task::{ready, Context, Poll};
use std::time::Duration;

use socket2::{SockRef, TcpKeepalive};

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, DuplexStream, ReadBuf};
use tokio::net::TcpStream;
use tokio::sync::{broadcast, oneshot};

use wildflowerhealthio_rathole_settings::proxy_header::proxy_header;

use super::hello::{read_client_hello, ClientHello, HelloParser};
use super::refusal::{FirstBytes, NotAHello, Refusal, TunnelRefusal, Visitor};
use super::{Front, Limits};
use crate::domain::TunnelOutcome;
use crate::route::{Destination, Route};
use crate::tunnels::TunnelDown;

impl Front {
    /// Route one `:443` connection, from `visitor`.
    pub(super) async fn handle_tls(
        &self,
        mut client: TcpStream,
        visitor: Visitor,
        shutdown_rx: broadcast::Receiver<bool>,
    ) {
        let relay = match client.local_addr() {
            Ok(relay) => relay,
            Err(error) => {
                // The socket failed before a byte was read from it.
                let refusal = Refusal::NotAHello {
                    first_bytes: FirstBytes::of(&[]),
                    ended: NotAHello::ReadFailed(error),
                };
                self.refuse(&visitor, refusal);
                return;
            }
        };
        let (hello_bytes, server_name) = match self.read_server_name(&mut client).await {
            Ok(read) => read,
            Err(refusal) => {
                self.refuse(&visitor, refusal);
                return;
            }
        };
        let route = match self.router.resolve(&server_name) {
            Some(Destination::Tunnel(route)) => route,
            Some(Destination::Local(_)) => {
                self.serve_site(client, visitor.address, hello_bytes, shutdown_rx)
                    .await;
                return;
            }
            None => {
                self.refuse(&visitor, Refusal::UnknownTunnel { server_name });
                return;
            }
        };
        let (mut backend, device_finished) = match self.connect_to_tunnel(&route).await {
            Ok(connected) => connected,
            Err(refusal) => {
                self.refuse(&visitor, Refusal::at(route, refusal));
                return;
            }
        };
        tune(&client);
        if let Err(refusal) = send_preface(&mut backend, visitor.address, relay, &hello_bytes).await
        {
            self.refuse(&visitor, Refusal::at(route, refusal));
            return;
        }
        self.outcomes
            .record_for_tunnel(&route.tunnel_name, TunnelOutcome::Ok);
        pipe(self.limits, client, backend, device_finished, shutdown_rx).await;
    }

    /// Hand the connection from `visitor` to the relay's own site. The site's
    /// TLS reads the hello bytes already taken off the socket first, then the
    /// socket.
    async fn serve_site(
        &self,
        client: TcpStream,
        visitor: SocketAddr,
        hello_bytes: Vec<u8>,
        shutdown_rx: broadcast::Receiver<bool>,
    ) {
        tune(&client);
        let (client_read, client_write) = client.into_split();
        let rewound = tokio::io::join(
            std::io::Cursor::new(hello_bytes).chain(client_read),
            client_write,
        );
        self.site
            .serve(rewound, visitor, self.limits.hello_timeout, shutdown_rx)
            .await;
    }

    /// The ClientHello's bytes (to replay) and its server name, or, if the
    /// visitor sent no usable hello in time, the refusal, with what it did
    /// send.
    async fn read_server_name(&self, client: &mut TcpStream) -> Result<(Vec<u8>, String), Refusal> {
        let mut parser = HelloParser::default();
        let read = tokio::time::timeout(
            self.limits.hello_timeout,
            read_client_hello(client, &mut parser),
        )
        .await;
        let not_a_hello = |ended| Refusal::NotAHello {
            first_bytes: FirstBytes::of(parser.received()),
            ended,
        };
        let refusal = match read {
            Ok(Ok(ClientHello::ServerName(name))) => return Ok((parser.into_received(), name)),
            Ok(Ok(ClientHello::NoServerName(hello))) => Refusal::NoServerName(hello),
            // `read_client_hello` gives a verdict, so never `Incomplete`.
            Ok(Ok(ClientHello::Incomplete | ClientHello::Invalid)) => {
                not_a_hello(NotAHello::Invalid)
            }
            Ok(Ok(ClientHello::Closed)) => not_a_hello(NotAHello::Closed),
            Ok(Err(e)) => not_a_hello(NotAHello::ReadFailed(e)),
            Err(_) => Refusal::HelloTimeout {
                bytes_received: parser.received().len(),
            },
        };
        Err(refusal)
    }

    /// Hand rathole one end of a pipe as a visitor of the tunnel, and return
    /// the other, with the signal that the device has finished sending (see
    /// [`tunnel_pipe`]). The tunnel takes a visitor only while the device is
    /// connected and refuses it with [`TunnelDown`] otherwise. That refusal
    /// is where a known tunnel meets a down one, should the relay ever need
    /// to tell the device (wake-up push, #918). It waits only while the
    /// tunnel's queue of visitors is full, so running out of time means the
    /// device is connected but not taking visitors, not that it is down.
    async fn connect_to_tunnel(
        &self,
        route: &Route,
    ) -> Result<(DuplexStream, DeviceFinished), TunnelRefusal> {
        let (backend, visitor, device_finished) = tunnel_pipe();
        let connect = self.tunnels.connect(&route.tunnel_name, visitor);
        match tokio::time::timeout(self.limits.hello_timeout, connect).await {
            Ok(Ok(())) => Ok((backend, device_finished)),
            Ok(Err(TunnelDown)) => Err(TunnelRefusal::Down),
            Err(_) => Err(TunnelRefusal::Busy),
        }
    }
}

/// Copy bytes both ways between the visitor's `client` and the tunnel's
/// `backend`, passing on each side's end of sending as a half-close, until
/// both sides have finished, either fails, or the relay shuts down. Once the
/// device has finished sending (`device_finished`), the visitor has
/// [`Limits::drain_timeout`] to take what is still buffered for it; once it
/// has, it has [`Limits::close_grace`] left to finish sending too.
async fn pipe(
    limits: Limits,
    client: impl AsyncRead + AsyncWrite,
    backend: DuplexStream,
    device_finished: DeviceFinished,
    mut shutdown_rx: broadcast::Receiver<bool>,
) {
    let (mut client_read, mut client_write) = tokio::io::split(client);
    let (mut backend_read, mut backend_write) = tokio::io::split(backend);
    let to_tunnel = copy_then_close(&mut client_read, &mut backend_write);
    let to_visitor = async {
        let drain_deadline = async {
            // A dropped sender resolves the receiver too: both mean finished.
            let _ = device_finished.await;
            tokio::time::sleep(limits.drain_timeout).await;
        };
        tokio::select! {
            finished = copy_then_close(&mut backend_read, &mut client_write) => finished,
            () = drain_deadline => Err(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                "the visitor did not take the device's last bytes within the drain timeout",
            )),
        }
    };
    let piped = async {
        tokio::pin!(to_tunnel, to_visitor);
        tokio::select! {
            finished = &mut to_visitor => {
                if finished.is_ok() {
                    match tokio::time::timeout(limits.close_grace, to_tunnel).await {
                        Ok(finished) => log_pipe_error(finished),
                        Err(_) => tracing::debug!("pipe ended: the visitor outstayed the close grace"),
                    }
                } else {
                    log_pipe_error(finished);
                }
            }
            finished = &mut to_tunnel => {
                if finished.is_ok() {
                    log_pipe_error(to_visitor.await);
                } else {
                    log_pipe_error(finished);
                }
            }
        }
    };
    tokio::select! {
        () = piped => {}
        _ = shutdown_rx.recv() => {}
    }
}

/// Resolves once the device has finished sending into its [`TunnelEnd`].
type DeviceFinished = oneshot::Receiver<()>;

/// A pipe for one visitor: the front's end, the end rathole takes as the
/// visitor of the tunnel, and the signal that the device has finished
/// sending.
fn tunnel_pipe() -> (DuplexStream, TunnelEnd, DeviceFinished) {
    let (backend, stream) = tokio::io::duplex(PIPE_BUFFER_SIZE);
    let (finished, device_finished) = oneshot::channel();
    let tunnel_end = TunnelEnd {
        stream,
        finished: Some(finished),
    };
    (backend, tunnel_end, device_finished)
}

/// rathole's end of a visitor's pipe. When rathole shuts down its writing
/// half (the device has finished sending) or drops it, it drops `finished`,
/// which resolves the front's [`DeviceFinished`]. Reading it, the front would
/// learn that only after taking every byte still buffered ahead of the end.
#[derive(Debug)]
struct TunnelEnd {
    stream: DuplexStream,
    finished: Option<oneshot::Sender<()>>,
}

impl AsyncRead for TunnelEnd {
    fn poll_read(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.get_mut().stream).poll_read(cx, buf)
    }
}

impl AsyncWrite for TunnelEnd {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.get_mut().stream).poll_write(cx, buf)
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.get_mut().stream).poll_flush(cx)
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        let tunnel_end = self.get_mut();
        let shut_down = ready!(Pin::new(&mut tunnel_end.stream).poll_shutdown(cx));
        tunnel_end.finished.take();
        Poll::Ready(shut_down)
    }
}

/// Copy `from` into `to` until `from` ends, then shut down `to`'s writing
/// half, passing the end on.
async fn copy_then_close(
    from: &mut (impl AsyncRead + Unpin),
    to: &mut (impl AsyncWrite + Unpin),
) -> std::io::Result<()> {
    tokio::io::copy(from, to).await?;
    to.shutdown().await
}

/// Log why one direction of the pipe failed, if it did.
fn log_pipe_error(finished: std::io::Result<()>) {
    if let Err(e) = finished {
        tracing::debug!("pipe ended: {e}");
    }
}

/// Bytes the pipe to a tunnel buffers in each direction.
const PIPE_BUFFER_SIZE: usize = 64 * 1024;

/// First keepalive probe after this long with nothing received.
const KEEPALIVE_TIME: Duration = Duration::from_secs(60);
/// Gap between unanswered probes.
#[cfg(any(target_os = "linux", target_os = "macos"))]
const KEEPALIVE_INTERVAL: Duration = Duration::from_secs(10);
/// Unanswered probes before the kernel drops the connection, so a vanished
/// peer is noticed after about two minutes.
#[cfg(any(target_os = "linux", target_os = "macos"))]
const KEEPALIVE_RETRIES: u32 = 6;

/// Set TCP_NODELAY (the bytes are TLS records, already framed) and TCP
/// keepalive on a visitor's socket, piped or served by the site. Failures are
/// ignored: neither is needed for correctness.
fn tune(stream: &TcpStream) {
    let _ = stream.set_nodelay(true);
    let keepalive = TcpKeepalive::new().with_time(KEEPALIVE_TIME);
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    let keepalive = keepalive
        .with_interval(KEEPALIVE_INTERVAL)
        .with_retries(KEEPALIVE_RETRIES);
    let _ = SockRef::from(stream).set_tcp_keepalive(&keepalive);
}

/// Write the PROXY header and then the visitor's hello bytes to the tunnel,
/// as one write, or say why that failed.
async fn send_preface(
    backend: &mut (impl AsyncWrite + Unpin),
    visitor: SocketAddr,
    relay: SocketAddr,
    hello_bytes: &[u8],
) -> Result<(), TunnelRefusal> {
    let mut preface = proxy_header(visitor, relay).map_err(TunnelRefusal::ProxyHeaderFailed)?;
    preface.extend_from_slice(hello_bytes);
    backend
        .write_all(&preface)
        .await
        .map_err(TunnelRefusal::Closed)
}

#[cfg(test)]
mod tests {
    use tokio::time::Instant;

    use super::*;

    /// Once the device has finished, a visitor that stops reading with the
    /// device's last bytes still buffered for it keeps its pipe only until
    /// the drain timeout.
    #[tokio::test(start_paused = true)]
    async fn a_visitor_that_stops_reading_keeps_its_pipe_only_until_the_drain_timeout() {
        let limits = Limits::default();
        let (backend, mut device, device_finished) = tunnel_pipe();
        // The visitor's socket takes 1 KiB and is never read.
        let (_visitor, client) = tokio::io::duplex(1024);
        device.write_all(&[0; 32 * 1024]).await.unwrap();
        device.shutdown().await.unwrap();
        let (_shutdown_tx, shutdown_rx) = broadcast::channel(1);

        let started = Instant::now();
        let piped = pipe(limits, client, backend, device_finished, shutdown_rx);
        tokio::time::timeout(limits.drain_timeout + limits.close_grace, piped)
            .await
            .expect("the pipe should end");
        assert!(started.elapsed() >= limits.drain_timeout);
    }
}
