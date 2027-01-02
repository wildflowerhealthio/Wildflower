//! The tunnel listener: the visitor streams the tunnel's rathole client hands
//! over in process, accepted by [`TunnelListener`] and served by
//! [`TunnelListener::serve`]. Each connection completes its opening handshake
//! before HTTP, in [`handshake_tunnel_connection`]: its PROXY protocol v2
//! header, when it has one, for the visitor's address (see [`proxy_header`]),
//! then its TLS for the server's domain (see [`tls`]). It is the server's only
//! listener.

mod proxy_header;
pub(crate) mod tls;

use std::collections::HashMap;
use std::net::SocketAddr;
use std::pin::pin;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use anyhow::Context;
use axum::extract::ConnectInfo;
use axum::Router;
use hyper::server::conn::http1;
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::service::TowerToHyperService;
use tokio::sync::{mpsc, OwnedSemaphorePermit, Semaphore};
use tokio::task::JoinSet;
use tokio_rustls::server::TlsStream;
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;
use tower::ServiceExt;
use wildflowerhealthio_kitchen_sink::rate_limit::ClientKey;
use wildflowerhealthio_tunnel::TunnelStream;

use self::tls::TunnelTlsAcceptor;

/// Connection limits and timeouts for the tunnel listener.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Limits {
    /// One server's tunnel connections open at once, handshaking or served. Past
    /// this, a handed-over stream is closed as the listener takes it, before
    /// its handshake. An upgraded connection leaves the count. 64 is ten
    /// browsers' six connections each with room to spare, a quarter of the
    /// 256 descriptors a macOS or iOS process has by default (1024 on Linux).
    /// The process's databases, its other servers and the streams still
    /// queued in the tunnel share those.
    pub(crate) max_connections: usize,
    /// Of those, how many one visitor address may hold: an IPv4 address or
    /// an IPv6 `/64` (see [`TunnelVisitor::client_key`]), the connections
    /// that named no address sharing one. Past this, a connection is closed
    /// once its PROXY header is read, before its TLS. 16 is two browsers'
    /// six connections each with room to spare, and leaves it to four
    /// addresses to fill [`max_connections`](Self::max_connections).
    pub(crate) max_connections_per_address: usize,
    /// Of those, how many may be handshaking at once. Past this, the
    /// listener takes no more streams from the tunnel until one is ready or
    /// closed: a handshake ends within [`handshake_timeout`](Self::handshake_timeout),
    /// so a stream waits in the tunnel's backlog rather than being closed.
    pub(crate) max_handshaking: usize,
    /// How long a tunnel connection has to complete its opening handshake
    /// before it is closed: to send its PROXY header, when it opens with one,
    /// and to complete its TLS handshake. The relay writes the header the
    /// moment it connects, and a TLS 1.3 handshake takes one round trip, so
    /// only a stalled or hostile sender waits this long.
    pub(crate) handshake_timeout: Duration,
    /// How long a served connection has to send a request's head, from its
    /// handshake or the end of its last response: hyper's header read
    /// timeout. A connection left idle that long is closed. While a request
    /// is in flight, its body or its answer, nothing bounds it.
    pub(crate) idle_timeout: Duration,
}

/// How long the listener goes between warnings that it is closing streams at
/// [`Limits::max_connections`].
const OPEN_CAP_WARNING_INTERVAL: Duration = Duration::from_secs(60);

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_connections: 64,
            max_connections_per_address: 16,
            max_handshaking: 32,
            handshake_timeout: Duration::from_secs(5),
            idle_timeout: Duration::from_secs(30),
        }
    }
}

/// A tunnel connection whose opening handshake is done, ready for HTTP: its
/// TLS, over the stream with the bytes read for a PROXY header and not part
/// of one read again first.
pub(crate) type TunnelTlsStream = TlsStream<proxy_header::Rewound<TunnelStream>>;

/// The visitor behind a tunnel connection: the tunnel listener's connect info.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct TunnelVisitor {
    /// The visitor's address, from the connection's PROXY header. `None` when
    /// it had no header or the header named no address.
    pub(crate) client_address: Option<SocketAddr>,
}

impl TunnelVisitor {
    /// What the visitor's limits are kept under: its address's [`ClientKey`]
    /// (its IPv4 address, or its IPv6 address's `/64`), or `None` when its
    /// connection named no address.
    pub(crate) fn client_key(self) -> Option<ClientKey> {
        self.client_address
            .map(|client_address| ClientKey::from(client_address.ip()))
    }
}

/// How many tunnel connections each visitor address has open, handshaking
/// or served.
type OpenByAddress = Arc<Mutex<HashMap<Option<ClientKey>, usize>>>;

/// One connection's place under [`Limits::max_connections_per_address`],
/// given back when it is dropped.
struct AddressPlace {
    open_by_address: OpenByAddress,
    client_key: Option<ClientKey>,
}

impl AddressPlace {
    /// A place for one more connection from `client_key`, or `None` when it
    /// already holds `max_connections_per_address`.
    fn take(
        open_by_address: &OpenByAddress,
        max_connections_per_address: usize,
        client_key: Option<ClientKey>,
    ) -> Option<Self> {
        let mut open = open_by_address
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let open_for_address = open.entry(client_key).or_default();
        if *open_for_address >= max_connections_per_address {
            return None;
        }
        *open_for_address += 1;
        Some(Self {
            open_by_address: Arc::clone(open_by_address),
            client_key,
        })
    }
}

impl Drop for AddressPlace {
    fn drop(&mut self) {
        let mut open = self
            .open_by_address
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some(open_for_address) = open.get_mut(&self.client_key) {
            *open_for_address -= 1;
            if *open_for_address == 0 {
                open.remove(&self.client_key);
            }
        }
    }
}

/// A tunnel connection [`TunnelListener::accept`] returns, ready for HTTP.
pub(crate) struct TunnelConnection {
    pub(crate) tls_stream: TunnelTlsStream,
    pub(crate) tunnel_visitor: TunnelVisitor,
    /// The connection's place under [`Limits::max_connections`], given back
    /// when it is dropped with the connection.
    open_permit: OwnedSemaphorePermit,
    /// Its place under [`Limits::max_connections_per_address`], given back
    /// the same way.
    address_place: AddressPlace,
}

/// What a handed-over stream's handshake task returns: the connection, or
/// `None` for a certificate validation, answered and closed.
type Handshake = anyhow::Result<Option<TunnelConnection>>;

/// The listener over the visitor streams the tunnel hands over.
///
/// # Remarks
///
/// Running a connection's opening handshake inside
/// [`accept`](Self::accept) would let one slow sender stall every connection
/// behind it. Instead each handed-over stream handshakes on a task of its
/// own, and `accept` returns whichever is ready first. A connection whose
/// handshake fails, or that was a certificate validation and is done, is
/// closed alone. At most [`Limits::max_handshaking`] handshake at once; the
/// rest wait in the tunnel's backlog. A stream taken while
/// [`Limits::max_connections`] are open is closed at once, and one whose
/// address already holds [`Limits::max_connections_per_address`] once its
/// PROXY header is read. Dropping the
/// listener, which [`serve`](Self::serve) does once its shutdown begins,
/// aborts the handshakes still running.
pub(crate) struct TunnelListener {
    /// The visitor streams the tunnel hands over.
    tunnel_stream_rx: mpsc::Receiver<TunnelStream>,
    /// The acceptor each connection's TLS handshake completes with.
    tls_acceptor: TunnelTlsAcceptor,
    limits: Limits,
    /// One permit per connection open, handshaking or served.
    open_connections: Arc<Semaphore>,
    /// Each visitor address's count of those.
    open_by_address: OpenByAddress,
    /// When the listener last warned that it closed a stream for want of a
    /// permit, so that it warns once an [`OPEN_CAP_WARNING_INTERVAL`] rather
    /// than for every stream past the cap.
    open_cap_warned_at: Option<tokio::time::Instant>,
    /// The handed-over streams whose opening handshake is running.
    handshaking: JoinSet<Handshake>,
}

impl TunnelListener {
    /// A listener over the streams arriving on `tunnel_stream_rx`, accepting
    /// each one's TLS with `tls_acceptor`, within `limits`.
    pub(crate) fn new(
        tunnel_stream_rx: mpsc::Receiver<TunnelStream>,
        tls_acceptor: TunnelTlsAcceptor,
        limits: Limits,
    ) -> Self {
        Self {
            tunnel_stream_rx,
            tls_acceptor,
            limits,
            open_connections: Arc::new(Semaphore::new(limits.max_connections)),
            open_by_address: OpenByAddress::default(),
            open_cap_warned_at: None,
            handshaking: JoinSet::new(),
        }
    }

    /// The next tunnel connection whose opening handshake is done.
    pub(crate) async fn accept(&mut self) -> TunnelConnection {
        loop {
            // A closed `tunnel_stream_rx` (the tunnel hands over no more) or an
            // empty `handshaking` disables its branch; with both, there is no
            // connection to come. A full `handshaking` leaves the streams
            // waiting in `tunnel_stream_rx`.
            tokio::select! {
                Some(tunnel_stream) = self.tunnel_stream_rx.recv(),
                    if self.handshaking.len() < self.limits.max_handshaking =>
                {
                    let Ok(open_permit) = self.open_connections.clone().try_acquire_owned() else {
                        if self
                            .open_cap_warned_at
                            .is_none_or(|warned_at| warned_at.elapsed() >= OPEN_CAP_WARNING_INTERVAL)
                        {
                            tracing::warn!(
                                "{} tunnel connections are open: closing new ones until one ends",
                                self.limits.max_connections
                            );
                            self.open_cap_warned_at = Some(tokio::time::Instant::now());
                        }
                        continue;
                    };
                    self.handshaking.spawn(handshake_tunnel_connection(
                        tunnel_stream,
                        self.tls_acceptor.clone(),
                        self.limits,
                        open_permit,
                        Arc::clone(&self.open_by_address),
                    ));
                }
                Some(handshake) = self.handshaking.join_next() => match handshake {
                    Ok(Ok(Some(connection))) => return connection,
                    // A certificate validation, answered and closed.
                    Ok(Ok(None)) => {}
                    Ok(Err(error)) => tracing::debug!("closed a tunnel connection: {error:#}"),
                    Err(join_error) => {
                        tracing::error!("a tunnel connection's handshake failed: {join_error}");
                    }
                },
                else => std::future::pending().await,
            }
        }
    }

    /// Serve `router` over HTTP/1 on every connection the listener accepts,
    /// until `shutdown` is cancelled. Each request carries its [`TunnelVisitor`] as
    /// [`ConnectInfo`]. A connection is closed once it has gone
    /// [`Limits::idle_timeout`] without sending a request's head. Cancelling
    /// stops the listener accepting and asks each open connection to close
    /// once its request in flight is answered; the call returns when they
    /// have.
    ///
    /// # Remarks
    ///
    /// The connections are served with hyper's own HTTP/1 builder, not
    /// hyper-util's `auto` one, which still speaks HTTP/2 to a connection that
    /// opens with its preface when upgrades are on, `http1_only` or not.
    /// [`Limits::idle_timeout`] bounds HTTP/1 connections only.
    pub(crate) async fn serve(mut self, router: Router, shutdown: CancellationToken) {
        let mut connection_builder = http1::Builder::new();
        connection_builder
            .timer(TokioTimer::new())
            .header_read_timeout(self.limits.idle_timeout);
        let connection_tasks = TaskTracker::new();
        loop {
            let TunnelConnection {
                tls_stream,
                tunnel_visitor,
                open_permit,
                address_place,
            } = tokio::select! {
                connection = self.accept() => connection,
                () = shutdown.cancelled() => break,
            };
            let router = router.clone().map_request(
                move |mut request: axum::http::Request<hyper::body::Incoming>| {
                    request.extensions_mut().insert(ConnectInfo(tunnel_visitor));
                    request
                },
            );
            let connection = connection_builder
                .serve_connection(TokioIo::new(tls_stream), TowerToHyperService::new(router))
                .with_upgrades();
            let shutdown = shutdown.clone();
            connection_tasks.spawn(async move {
                let mut connection = pin!(connection);
                let served = tokio::select! {
                    served = connection.as_mut() => served,
                    () = shutdown.cancelled() => {
                        connection.as_mut().graceful_shutdown();
                        connection.await
                    }
                };
                if let Err(error) = served {
                    tracing::debug!("a tunnel connection ended: {error}");
                }
                drop(open_permit);
                drop(address_place);
            });
        }
        drop(self);
        connection_tasks.close();
        connection_tasks.wait().await;
    }
}

/// Run a handed-over `tunnel_stream`'s opening handshake, returning the
/// connection with the visitor behind it, its `open_permit` and its place
/// in `open_by_address`. Every step a tunnel connection takes before HTTP
/// happens here, in order, all under one [`Limits::handshake_timeout`]:
/// reading its PROXY header, taking its address's place, then accepting its
/// TLS with `tls_acceptor`. Returns `None` for a certificate validation handshake,
/// which is answered and closed.
///
/// # Errors
///
/// Returns an error, and the connection is closed, when the header is
/// malformed (see [`read_client_address`](proxy_header::read_client_address)),
/// its address already holds [`Limits::max_connections_per_address`],
/// the TLS handshake fails (see [`TunnelTlsAcceptor::accept`]), or the two
/// don't finish in time.
async fn handshake_tunnel_connection(
    tunnel_stream: TunnelStream,
    tls_acceptor: TunnelTlsAcceptor,
    limits: Limits,
    open_permit: OwnedSemaphorePermit,
    open_by_address: OpenByAddress,
) -> Handshake {
    tokio::time::timeout(limits.handshake_timeout, async {
        let (stream, client_address) = proxy_header::read_client_address(tunnel_stream).await?;
        let tunnel_visitor = TunnelVisitor { client_address };
        let address_place = AddressPlace::take(
            &open_by_address,
            limits.max_connections_per_address,
            tunnel_visitor.client_key(),
        )
        .with_context(|| {
            format!(
                "its address already has {} connections open",
                limits.max_connections_per_address
            )
        })?;
        let tls_stream = tls_acceptor.accept(stream).await?;
        anyhow::Ok(tls_stream.map(|tls_stream| TunnelConnection {
            tls_stream,
            tunnel_visitor,
            open_permit,
            address_place,
        }))
    })
    .await
    .context("the PROXY header and TLS handshake didn't finish in time")?
}

#[cfg(test)]
mod tests {
    use super::proxy_header::tests::proxy_header;
    use super::tls::tests::{connect, tls_acceptor, DOMAIN};
    use super::*;
    use axum::http::{header, StatusCode};
    use axum::routing::{get, post};
    use rustls::pki_types::CertificateDer;
    use tokio::io::{AsyncReadExt, AsyncWriteExt, DuplexStream};
    use tokio::task::JoinHandle;
    use tokio_rustls::client;

    /// The bytes an HTTP request starts with.
    const REQUEST_START: &[u8] = b"GET";

    /// A listener within `limits` over a channel of `backlog` streams, with
    /// TLS for [`DOMAIN`], and the certificate a visitor trusts.
    fn listener_within(
        limits: Limits,
        backlog: usize,
    ) -> (
        mpsc::Sender<TunnelStream>,
        TunnelListener,
        CertificateDer<'static>,
    ) {
        let (tunnel_stream_tx, tunnel_stream_rx) = mpsc::channel(backlog);
        let (tls_acceptor, certificate) = tls_acceptor();
        (
            tunnel_stream_tx,
            TunnelListener::new(tunnel_stream_rx, tls_acceptor, limits),
            certificate,
        )
    }

    /// [`listener_within`] the default limits.
    fn listener(
        backlog: usize,
    ) -> (
        mpsc::Sender<TunnelStream>,
        TunnelListener,
        CertificateDer<'static>,
    ) {
        listener_within(Limits::default(), backlog)
    }

    /// Hand `tunnel_stream_tx` a stream whose visitor sends `bytes`, and
    /// return the visitor's end.
    async fn hand_over(
        tunnel_stream_tx: &mpsc::Sender<TunnelStream>,
        bytes: &[u8],
    ) -> DuplexStream {
        let (mut visitor, tunnel_stream) = tokio::io::duplex(64 * 1024);
        visitor.write_all(bytes).await.expect("write");
        tunnel_stream_tx
            .send(Box::new(tunnel_stream))
            .await
            .expect("the listener takes streams");
        visitor
    }

    /// Complete the visitor's TLS handshake while the listener accepts, send
    /// the request's first bytes, and return what the accepted connection
    /// reads and the visitor behind it. The handshake runs alongside
    /// `accept`, which is what completes the server's side.
    async fn accept_over_tls(
        listener: &mut TunnelListener,
        visitor: DuplexStream,
        certificate: &CertificateDer<'static>,
    ) -> (Vec<u8>, TunnelVisitor) {
        let (client, mut connection) =
            tokio::join!(connect(visitor, certificate, DOMAIN), listener.accept());
        let mut client = client.expect("the visitor's handshake completes");
        client.write_all(REQUEST_START).await.expect("write");
        let mut request_start = vec![0; REQUEST_START.len()];
        connection
            .tls_stream
            .read_exact(&mut request_start)
            .await
            .expect("the request follows");
        (request_start, connection.tunnel_visitor)
    }

    /// The visitor's end reads the end of the stream: the server closed it.
    async fn assert_closed(visitor: &mut DuplexStream, what: &str) {
        let mut unread = Vec::new();
        assert_eq!(
            visitor.read_to_end(&mut unread).await.expect("read"),
            0,
            "{what}"
        );
    }

    #[tokio::test]
    async fn a_connection_is_accepted_with_its_visitor_address() {
        let (tunnel_stream_tx, mut listener, certificate) = listener(1);
        for source in ["192.0.2.1:4711", "[2001:db8::1]:4711"] {
            let visitor = hand_over(&tunnel_stream_tx, &proxy_header(source)).await;

            let (request_start, tunnel_visitor) =
                accept_over_tls(&mut listener, visitor, &certificate).await;

            assert_eq!(tunnel_visitor.client_address, Some(source.parse().unwrap()));
            assert_eq!(request_start, REQUEST_START);
        }
    }

    #[tokio::test]
    async fn a_connection_without_a_header_is_accepted_with_no_visitor_address() {
        let (tunnel_stream_tx, mut listener, certificate) = listener(1);
        let visitor = hand_over(&tunnel_stream_tx, &[]).await;

        let (request_start, tunnel_visitor) =
            accept_over_tls(&mut listener, visitor, &certificate).await;

        assert_eq!(tunnel_visitor.client_address, None);
        assert_eq!(request_start, REQUEST_START);
    }

    /// A malformed header closes that connection, unaccepted: its visitor reads
    /// the end of the stream, and the next connection is accepted.
    #[tokio::test]
    async fn a_malformed_header_closes_the_connection_and_the_next_is_accepted() {
        let (tunnel_stream_tx, mut listener, certificate) = listener(2);
        let mut malformed = proxy_header("192.0.2.1:4711");
        malformed[ppp::v2::PROTOCOL_PREFIX.len()] = 0x11;
        let mut malformed_visitor = hand_over(&tunnel_stream_tx, &malformed).await;
        let visitor = hand_over(&tunnel_stream_tx, &[]).await;

        let (request_start, _) = accept_over_tls(&mut listener, visitor, &certificate).await;

        assert_eq!(request_start, REQUEST_START);
        assert_closed(&mut malformed_visitor, "the malformed connection is closed").await;
    }

    /// A connection that isn't TLS after its header is closed, unaccepted.
    #[tokio::test]
    async fn a_plain_http_connection_is_closed_and_the_next_is_accepted() {
        let (tunnel_stream_tx, mut listener, certificate) = listener(2);
        let mut plain_visitor = hand_over(&tunnel_stream_tx, b"GET / HTTP/1.1\r\n\r\n").await;
        let visitor = hand_over(&tunnel_stream_tx, &[]).await;

        let (request_start, _) = accept_over_tls(&mut listener, visitor, &certificate).await;

        assert_eq!(request_start, REQUEST_START);
        let mut answer = Vec::new();
        let _ = plain_visitor.read_to_end(&mut answer).await;
        assert!(
            !answer.starts_with(b"HTTP/"),
            "no HTTP answer to a connection without TLS"
        );
    }

    /// A visitor that sends nothing doesn't hold up the connection behind it,
    /// and is closed once its time is up.
    #[tokio::test(start_paused = true)]
    async fn a_stalled_connection_does_not_hold_up_the_next() {
        let (tunnel_stream_tx, mut listener, certificate) = listener(2);
        let mut stalled_visitor = hand_over(&tunnel_stream_tx, &[]).await;
        let visitor = hand_over(&tunnel_stream_tx, &[]).await;

        let (request_start, _) = accept_over_tls(&mut listener, visitor, &certificate).await;
        assert_eq!(request_start, REQUEST_START);

        // Accepting again lets the stalled handshake time out.
        let next_accept =
            tokio::time::timeout(Limits::default().handshake_timeout * 2, listener.accept()).await;
        assert!(next_accept.is_err(), "nothing else is accepted");
        assert_closed(&mut stalled_visitor, "the stalled connection is closed").await;
    }

    /// The timeout covers the TLS handshake too: a visitor that sends its
    /// PROXY header and then stalls is closed once its time is up.
    #[tokio::test(start_paused = true)]
    async fn a_connection_stalled_before_its_handshake_is_closed() {
        let (tunnel_stream_tx, mut listener, _) = listener(1);
        let mut stalled_visitor =
            hand_over(&tunnel_stream_tx, &proxy_header("192.0.2.1:4711")).await;

        let accepted =
            tokio::time::timeout(Limits::default().handshake_timeout * 2, listener.accept()).await;

        assert!(accepted.is_err(), "nothing is accepted");
        assert_closed(&mut stalled_visitor, "the stalled connection is closed").await;
    }

    /// Past [`Limits::max_handshaking`] connections handshaking, the rest
    /// are left in the tunnel's backlog until one of them is done.
    #[tokio::test(start_paused = true)]
    async fn connections_past_the_handshaking_cap_wait_in_the_backlog() {
        let limits = Limits::default();
        let (tunnel_stream_tx, mut listener, certificate) = listener(limits.max_handshaking + 1);
        let mut stalled_visitors = Vec::new();
        for _ in 0..limits.max_handshaking {
            stalled_visitors.push(hand_over(&tunnel_stream_tx, &[]).await);
        }
        let visitor = hand_over(&tunnel_stream_tx, &[]).await;

        let accepted = tokio::time::timeout(limits.handshake_timeout / 2, listener.accept()).await;

        assert!(accepted.is_err(), "the stalled connections fill the cap");
        assert_eq!(listener.handshaking.len(), limits.max_handshaking);
        assert_eq!(listener.tunnel_stream_rx.len(), 1, "the last waits");

        // Once the stalled connections time out, the waiting one is taken.
        let (request_start, _) = accept_over_tls(&mut listener, visitor, &certificate).await;
        assert_eq!(request_start, REQUEST_START);
    }

    /// Once the tunnel hands over no more streams and none is handshaking,
    /// `accept` waits rather than spinning or returning.
    #[tokio::test(start_paused = true)]
    async fn accept_waits_once_the_tunnel_is_gone() {
        let (tunnel_stream_tx, mut listener, _) = listener(1);
        drop(tunnel_stream_tx);

        let accepted = tokio::time::timeout(Duration::from_secs(60), listener.accept()).await;

        assert!(accepted.is_err(), "nothing is accepted");
    }

    /// Past [`Limits::max_connections`] open, a handed-over stream is closed
    /// before its handshake; once an open connection closes, the next is
    /// accepted.
    #[tokio::test(start_paused = true)]
    async fn connections_past_the_open_cap_are_closed_before_their_handshake() {
        let limits = Limits {
            max_connections: 2,
            ..Limits::default()
        };
        let (tunnel_stream_tx, mut listener, certificate) = listener_within(limits, 1);
        let mut open_connections = Vec::new();
        for _ in 0..limits.max_connections {
            let visitor = hand_over(&tunnel_stream_tx, &[]).await;
            let (client, connection) =
                tokio::join!(connect(visitor, &certificate, DOMAIN), listener.accept());
            open_connections.push((
                client.expect("the visitor's handshake completes"),
                connection,
            ));
        }

        let past_the_cap = hand_over(&tunnel_stream_tx, &[]).await;
        let (refused, accepted) = tokio::join!(
            connect(past_the_cap, &certificate, DOMAIN),
            tokio::time::timeout(limits.handshake_timeout * 2, listener.accept()),
        );

        assert!(
            refused.is_err(),
            "the connection past the cap gets no handshake"
        );
        assert!(accepted.is_err(), "nothing is accepted past the cap");

        drop(open_connections.pop());
        let visitor = hand_over(&tunnel_stream_tx, &[]).await;
        let (request_start, _) = accept_over_tls(&mut listener, visitor, &certificate).await;
        assert_eq!(request_start, REQUEST_START);
    }

    /// Past [`Limits::max_connections_per_address`] open from one address, a
    /// connection from it is closed before its TLS while another address's
    /// is accepted; once one of the address's connections closes, its next
    /// is accepted.
    #[tokio::test(start_paused = true)]
    async fn connections_past_an_address_s_share_are_closed_before_their_tls() {
        const CROWDED: &str = "192.0.2.1:4711";
        let limits = Limits {
            max_connections_per_address: 2,
            ..Limits::default()
        };
        let (tunnel_stream_tx, mut listener, certificate) = listener_within(limits, 1);
        let mut open_connections = Vec::new();
        for _ in 0..limits.max_connections_per_address {
            let visitor = hand_over(&tunnel_stream_tx, &proxy_header(CROWDED)).await;
            let (client, connection) =
                tokio::join!(connect(visitor, &certificate, DOMAIN), listener.accept());
            open_connections.push((
                client.expect("the visitor's handshake completes"),
                connection,
            ));
        }

        let past_the_share = hand_over(&tunnel_stream_tx, &proxy_header(CROWDED)).await;
        let (refused, accepted) = tokio::join!(
            connect(past_the_share, &certificate, DOMAIN),
            tokio::time::timeout(limits.handshake_timeout * 2, listener.accept()),
        );
        assert!(
            refused.is_err(),
            "the connection past the share gets no TLS"
        );
        assert!(accepted.is_err(), "nothing is accepted past the share");

        let other = hand_over(&tunnel_stream_tx, &proxy_header("198.51.100.9:4711")).await;
        let (request_start, _) = accept_over_tls(&mut listener, other, &certificate).await;
        assert_eq!(request_start, REQUEST_START, "another address is accepted");

        drop(open_connections.pop());
        let visitor = hand_over(&tunnel_stream_tx, &proxy_header(CROWDED)).await;
        let (request_start, _) = accept_over_tls(&mut listener, visitor, &certificate).await;
        assert_eq!(request_start, REQUEST_START);
    }

    /// The limits the serving tests run with: a 1 s idle timeout.
    fn serving_limits() -> Limits {
        Limits {
            idle_timeout: Duration::from_secs(1),
            ..Limits::default()
        }
    }

    /// How long `GET /slow` takes to answer: longer than
    /// [`serving_limits`]'s idle timeout.
    const SLOW_ANSWER_DELAY: Duration = Duration::from_secs(3);

    /// [`serve_until`] a shutdown that never comes.
    fn serve_within(limits: Limits) -> (mpsc::Sender<TunnelStream>, CertificateDer<'static>) {
        let (tunnel_stream_tx, certificate, _) = serve_until(CancellationToken::new(), limits);
        (tunnel_stream_tx, certificate)
    }

    /// Serve, within `limits` and until `shutdown`, a router answering
    /// `GET /` with `ok` at once, `GET /slow` with `slow` after
    /// [`SLOW_ANSWER_DELAY`], `POST /upload` with the request's body and
    /// `GET /echo` with [`echo_upgrade`], and return a sender onto its listener, the
    /// certificate a visitor trusts and the serving task.
    fn serve_until(
        shutdown: CancellationToken,
        limits: Limits,
    ) -> (
        mpsc::Sender<TunnelStream>,
        CertificateDer<'static>,
        JoinHandle<()>,
    ) {
        let (tunnel_stream_tx, listener, certificate) = listener_within(limits, 1);
        let router = Router::new()
            .route("/", get(|| async { "ok" }))
            .route(
                "/slow",
                get(|| async {
                    tokio::time::sleep(SLOW_ANSWER_DELAY).await;
                    "slow"
                }),
            )
            .route("/upload", post(|body: String| async move { body }))
            .route("/echo", get(echo_upgrade));
        let serving = tokio::spawn(listener.serve(router, shutdown));
        (tunnel_stream_tx, certificate, serving)
    }

    /// Upgrade the request's connection, as a WebSocket route does, to one that
    /// sends back what it is sent.
    async fn echo_upgrade(request: axum::extract::Request) -> impl axum::response::IntoResponse {
        tokio::spawn(async move {
            let upgraded = hyper::upgrade::on(request).await.expect("upgrade");
            let (mut reader, mut writer) = tokio::io::split(TokioIo::new(upgraded));
            tokio::io::copy(&mut reader, &mut writer).await
        });
        (
            StatusCode::SWITCHING_PROTOCOLS,
            [(header::CONNECTION, "upgrade"), (header::UPGRADE, "echo")],
        )
    }

    /// A visitor's TLS connection to a served listener.
    async fn connect_served(
        tunnel_stream_tx: &mpsc::Sender<TunnelStream>,
        certificate: &CertificateDer<'static>,
    ) -> client::TlsStream<DuplexStream> {
        let visitor = hand_over(tunnel_stream_tx, &[]).await;
        connect(visitor, certificate, DOMAIN)
            .await
            .expect("the visitor's handshake completes")
    }

    /// Send `GET path` over `client` and return the answer's body.
    async fn get_body(client: &mut client::TlsStream<DuplexStream>, path: &str) -> String {
        let request = format!("GET {path} HTTP/1.1\r\nHost: {DOMAIN}\r\n\r\n");
        client.write_all(request.as_bytes()).await.expect("write");
        read_body(client).await
    }

    /// Read one answer from `client` and return its body.
    async fn read_body(client: &mut client::TlsStream<DuplexStream>) -> String {
        let mut answer = Vec::new();
        loop {
            let mut chunk = [0; 1024];
            let read = client.read(&mut chunk).await.expect("the answer arrives");
            assert_ne!(read, 0, "the connection is open until answered");
            answer.extend_from_slice(&chunk[..read]);
            let answer = String::from_utf8_lossy(&answer);
            if let Some((head, body)) = answer.split_once("\r\n\r\n") {
                let content_length: usize = head
                    .lines()
                    .find_map(|line| line.strip_prefix("content-length: "))
                    .expect("a content-length")
                    .parse()
                    .expect("a length");
                if body.len() == content_length {
                    return body.to_owned();
                }
            }
        }
    }

    /// Read `client` until the server closes it, without a `close_notify`
    /// or with one.
    async fn read_until_closed(client: &mut client::TlsStream<DuplexStream>) {
        let mut unread = Vec::new();
        match client.read_to_end(&mut unread).await {
            Ok(_) => {}
            Err(error) => assert_eq!(error.kind(), std::io::ErrorKind::UnexpectedEof),
        }
    }

    /// A connection that sends no request head for the idle timeout is
    /// closed: one that never sent a request, and one whose answer is done.
    #[tokio::test(start_paused = true)]
    async fn an_idle_connection_is_closed_at_the_idle_timeout() {
        let limits = serving_limits();
        let (tunnel_stream_tx, certificate) = serve_within(limits);
        let mut silent = connect_served(&tunnel_stream_tx, &certificate).await;
        let mut answered = connect_served(&tunnel_stream_tx, &certificate).await;
        assert_eq!(get_body(&mut answered, "/").await, "ok");

        let closed = tokio::time::timeout(limits.idle_timeout * 2, async {
            read_until_closed(&mut silent).await;
            read_until_closed(&mut answered).await;
        })
        .await;

        assert!(closed.is_ok(), "both connections are closed");
    }

    /// A request that arrives just before the idle timeout is answered, and
    /// the connection then has the whole idle timeout again.
    #[tokio::test(start_paused = true)]
    async fn a_request_just_before_the_idle_timeout_is_answered() {
        let limits = serving_limits();
        let (tunnel_stream_tx, certificate) = serve_within(limits);
        let mut client = connect_served(&tunnel_stream_tx, &certificate).await;
        let just_before = limits.idle_timeout - Duration::from_millis(100);

        for _ in 0..2 {
            tokio::time::sleep(just_before).await;
            assert_eq!(get_body(&mut client, "/").await, "ok");
        }
    }

    /// The idle timeout doesn't bound a request in flight: an answer that
    /// takes longer still arrives.
    #[tokio::test(start_paused = true)]
    async fn an_answer_slower_than_the_idle_timeout_arrives() {
        let limits = serving_limits();
        assert!(SLOW_ANSWER_DELAY > limits.idle_timeout);
        let (tunnel_stream_tx, certificate) = serve_within(limits);
        let mut client = connect_served(&tunnel_stream_tx, &certificate).await;

        assert_eq!(get_body(&mut client, "/slow").await, "slow");
    }

    /// Nor does it bound a request's body: one that arrives after the idle
    /// timeout is still read and answered.
    #[tokio::test(start_paused = true)]
    async fn a_body_slower_than_the_idle_timeout_is_read() {
        let limits = serving_limits();
        let (tunnel_stream_tx, certificate) = serve_within(limits);
        let mut client = connect_served(&tunnel_stream_tx, &certificate).await;
        let head = format!("POST /upload HTTP/1.1\r\nHost: {DOMAIN}\r\nContent-Length: 4\r\n\r\n");
        client.write_all(head.as_bytes()).await.expect("write");

        tokio::time::sleep(limits.idle_timeout * 2).await;
        client.write_all(b"body").await.expect("write");

        assert_eq!(read_body(&mut client).await, "body");
    }

    /// A served connection keeps its place under [`Limits::max_connections`]
    /// until it is closed.
    #[tokio::test(start_paused = true)]
    async fn a_served_connection_counts_as_open_until_it_closes() {
        let limits = Limits {
            max_connections: 1,
            ..serving_limits()
        };
        let (tunnel_stream_tx, certificate) = serve_within(limits);
        let mut served = connect_served(&tunnel_stream_tx, &certificate).await;
        assert_eq!(get_body(&mut served, "/").await, "ok");

        let past_the_cap = hand_over(&tunnel_stream_tx, &[]).await;
        assert!(
            connect(past_the_cap, &certificate, DOMAIN).await.is_err(),
            "the connection past the cap gets no handshake"
        );

        read_until_closed(&mut served).await;
        // Paused time moves on only once every task is idle, so the closed
        // connection's place is free after this.
        tokio::time::sleep(Duration::from_millis(1)).await;
        let mut next = connect_served(&tunnel_stream_tx, &certificate).await;
        assert_eq!(get_body(&mut next, "/").await, "ok");
    }

    /// A connection that opens with the HTTP/2 preface is closed: the idle
    /// timeout bounds HTTP/1 connections only.
    #[tokio::test(start_paused = true)]
    async fn an_http_2_connection_is_closed() {
        let limits = serving_limits();
        let (tunnel_stream_tx, certificate) = serve_within(limits);
        let mut client = connect_served(&tunnel_stream_tx, &certificate).await;
        client
            .write_all(b"PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n")
            .await
            .expect("write the preface");
        // An empty SETTINGS frame.
        client
            .write_all(&[0, 0, 0, 4, 0, 0, 0, 0, 0])
            .await
            .expect("write the settings");

        let closed =
            tokio::time::timeout(limits.idle_timeout * 2, read_until_closed(&mut client)).await;

        assert!(closed.is_ok(), "the connection is closed");
    }

    /// Once `shutdown` is cancelled, a request in flight is still answered,
    /// an idle connection is closed, and `serve` returns.
    #[tokio::test(start_paused = true)]
    async fn a_request_in_flight_at_shutdown_is_answered_before_serve_returns() {
        // An idle timeout that can't be what closes the idle connection.
        let limits = Limits {
            idle_timeout: SLOW_ANSWER_DELAY * 10,
            ..Limits::default()
        };
        let shutdown = CancellationToken::new();
        let (tunnel_stream_tx, certificate, serving) = serve_until(shutdown.clone(), limits);
        let mut idle = connect_served(&tunnel_stream_tx, &certificate).await;
        let mut in_flight = connect_served(&tunnel_stream_tx, &certificate).await;

        let (body, ()) = tokio::join!(get_body(&mut in_flight, "/slow"), async {
            tokio::time::sleep(SLOW_ANSWER_DELAY / 2).await;
            shutdown.cancel();
        });

        assert_eq!(body, "slow");
        tokio::time::timeout(SLOW_ANSWER_DELAY, serving)
            .await
            .expect("serve returns once the connections have closed")
            .expect("the serving task doesn't panic");
        read_until_closed(&mut idle).await;
    }

    /// An upgraded connection stays open past the idle timeout, and no longer
    /// counts under [`Limits::max_connections`].
    #[tokio::test(start_paused = true)]
    async fn an_upgraded_connection_leaves_the_count_and_stays_open() {
        let limits = Limits {
            max_connections: 1,
            ..serving_limits()
        };
        let (tunnel_stream_tx, certificate) = serve_within(limits);
        let mut upgraded = connect_served(&tunnel_stream_tx, &certificate).await;
        let request = format!(
            "GET /echo HTTP/1.1\r\nHost: {DOMAIN}\r\nConnection: upgrade\r\nUpgrade: echo\r\n\r\n"
        );
        upgraded.write_all(request.as_bytes()).await.expect("write");
        let mut answer_head = Vec::new();
        while !answer_head.ends_with(b"\r\n\r\n") {
            answer_head.push(upgraded.read_u8().await.expect("the answer arrives"));
        }
        assert!(answer_head.starts_with(b"HTTP/1.1 101 "));

        tokio::time::sleep(limits.idle_timeout * 2).await;
        let mut next = connect_served(&tunnel_stream_tx, &certificate).await;
        assert_eq!(get_body(&mut next, "/").await, "ok");

        upgraded.write_all(b"ping").await.expect("write");
        let mut echoed = [0; 4];
        upgraded.read_exact(&mut echoed).await.expect("read");
        assert_eq!(&echoed, b"ping");
    }
}
