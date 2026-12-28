//! Development only: the whole Wildflower server, reached from a browser on
//! this machine. It sets a server up over a data folder, as `tests/serve.rs`
//! does, with a self-signed certificate for a made-up domain and a relay
//! nothing listens at, and hands each connection to `127.0.0.1:<port>` to the
//! tunnel listener as the relay would, behind a PROXY header naming the
//! visitor. It prints the server's origin, an Owner sign-in link and the
//! Chromium flags that reach it, and serves until Ctrl-C.
//!
//! How to run it and open it in a browser:
//! [Standalone Server How-To](../docs/Standalone%20Server%20How-To.md).

use std::io::{BufRead, Cursor};
use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};

use anyhow::{bail, Context};
use base64::Engine;
use rustls_acme::caches::DirCache;
use rustls_acme::CertCache;
use sha2::{Digest, Sha256};
use tokio::io::AsyncReadExt;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, watch};
use tokio_util::sync::CancellationToken;
use url::Url;
use wildflowerhealthio_authorization_server::SameDeviceSignInCodeMinter;
use wildflowerhealthio_shared_structures::authorization_app::AuthorizationAppBase;
use wildflowerhealthio_shared_structures::launcher::LauncherBase;
use wildflowerhealthio_shared_structures::{origin_string, ServerRuntimeConfig};
use wildflowerhealthio_tunnel::TunnelStream;
use wildflowerhealthio_wildflower_server::{
    set_up, CertificateAuthority, DeviceCertificateConfig, ServerObservers, WildflowerServerConfig,
};

/// The host app's build-time configuration, whose launcher, Authorization
/// app and host app client scopes a release build gives each server.
const HOST_APP_SHARED_CONFIG: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../host-app/tauri-shared-config.json"
));

/// The loopback port served when `--port` names none.
const DEFAULT_PORT: u16 = 8443;

/// The server's domain when `--domain` names none: a `.test` name, which no
/// DNS resolves.
const DEFAULT_DOMAIN: &str = "server.wildflower.test";

/// The CA the server orders from, which nothing answers at. The certificate
/// cached for the domain is valid for years, so the server deploys it and
/// orders nothing.
const CERTIFICATE_AUTHORITY: CertificateAuthority = CertificateAuthority::UnreachableForTests;

const USAGE: &str = "usage: serve_on_loopback <data folder> [--port <port>] [--domain <domain>] \
                     [--launcher-url <url>] [--authorization-url <url>]";

/// What the runner was asked to serve, from its command line.
struct RunnerArgs {
    /// The server's folder, holding its databases and certificate across runs.
    data_dir: PathBuf,
    port: u16,
    domain: String,
    /// The hosted launcher, both the server's launcher base and the page its
    /// launches open in, as a new server's are.
    launcher_url: Url,
    /// The hosted Wildflower Authorization app, both the server's
    /// Authorization app base and the page it opens at, as a new server's
    /// are.
    authorization_url: Url,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let shared_config: serde_json::Value =
        serde_json::from_str(HOST_APP_SHARED_CONFIG).context("read tauri-shared-config.json")?;
    let runner_args = parse_runner_args(&shared_config, std::env::args().skip(1))?;
    let origin = Url::parse(&format!("https://{}", runner_args.domain))
        .with_context(|| format!("--domain {} names no origin", runner_args.domain))?;
    let requested_address = SocketAddr::from((Ipv4Addr::LOCALHOST, runner_args.port));
    let listener = TcpListener::bind(requested_address)
        .await
        .with_context(|| format!("listen on {requested_address}; another --port may be free"))?;
    let loopback_address = listener.local_addr().context("the listener's address")?;

    std::fs::create_dir_all(&runner_args.data_dir)
        .with_context(|| format!("create {}", runner_args.data_dir.display()))?;
    let server_config = server_config(&shared_config, &runner_args)?;
    let certificate_pem = certificate_pem_cached_for(
        &runner_args.domain,
        &server_config.device_certificate.certificate_dir,
    )
    .await?;
    let certificate_pem_path = runner_args.data_dir.join("certificate.pem");
    std::fs::write(&certificate_pem_path, &certificate_pem)
        .with_context(|| format!("write {}", certificate_pem_path.display()))?;

    let server = set_up(server_config, observers(), &[]).await?;
    let tunnel_stream_tx = server.tunnel_stream_tx();
    let sign_in_code_minter = server.same_device_sign_in_code_minter();
    let shutdown = CancellationToken::new();
    let mut serving = tokio::spawn(server.serve(shutdown.clone()));

    println!(
        "Serving {} on {loopback_address} until Ctrl-C.",
        origin_string(&origin)
    );
    println!();
    println!("Chromium flags:");
    println!(
        "  --host-resolver-rules=\"MAP {}:443 {loopback_address}\" \
         --ignore-certificate-errors-spki-list={}",
        runner_args.domain,
        public_key_hash_of(&certificate_pem)?
    );
    println!(
        "The certificate, to trust instead: {}",
        certificate_pem_path.display()
    );
    println!();
    let owner_sign_in = OwnerSignInLinks {
        origin: &origin,
        authorization_url: &runner_args.authorization_url,
        sign_in_code_minter: &sign_in_code_minter,
    };
    owner_sign_in.print_link();

    let mut enter_rx = enter_presses();
    loop {
        tokio::select! {
            accepted = listener.accept() => match accepted {
                Ok((visitor, _)) => {
                    if let Err(error) = hand_over(&tunnel_stream_tx, visitor).await {
                        eprintln!("dropped a connection: {error:#}");
                    }
                }
                Err(error) => eprintln!("accept a connection: {error}"),
            },
            Some(()) = enter_rx.recv() => owner_sign_in.print_link(),
            interrupted = tokio::signal::ctrl_c() => {
                interrupted.context("listen for Ctrl-C")?;
                break;
            }
            served = &mut serving => {
                served.context("the server's task")??;
                bail!("the server stopped serving");
            }
        }
    }

    println!("Shutting down.");
    shutdown.cancel();
    serving.await.context("the server's task")?
}

/// Read the runner's command line, `args` without the program name: the data
/// folder, then any flags. A URL not given is `shared_config`'s.
fn parse_runner_args(
    shared_config: &serde_json::Value,
    mut args: impl Iterator<Item = String>,
) -> anyhow::Result<RunnerArgs> {
    let shared_url = |key: &str| {
        shared_config[key]
            .as_str()
            .with_context(|| format!("tauri-shared-config.json's {key}"))
            .and_then(|url| Url::parse(url).with_context(|| format!("{key} {url}")))
    };
    let mut data_dir = None;
    let mut port = DEFAULT_PORT;
    let mut domain = DEFAULT_DOMAIN.to_owned();
    let mut launcher_url = shared_url("launcher_base_url")?;
    let mut authorization_url = shared_url("authorization_app_base_url")?;
    while let Some(arg) = args.next() {
        let mut value_of = |flag: &str| {
            args.next()
                .with_context(|| format!("{flag} needs a value\n{USAGE}"))
        };
        match arg.as_str() {
            "--port" => {
                let value = value_of("--port")?;
                port = value
                    .parse()
                    .with_context(|| format!("--port {value} is not a port"))?;
            }
            "--domain" => domain = value_of("--domain")?,
            "--launcher-url" => {
                let value = value_of("--launcher-url")?;
                launcher_url =
                    Url::parse(&value).with_context(|| format!("--launcher-url {value}"))?;
            }
            "--authorization-url" => {
                let value = value_of("--authorization-url")?;
                authorization_url =
                    Url::parse(&value).with_context(|| format!("--authorization-url {value}"))?;
            }
            flag if flag.starts_with('-') => bail!("unknown option {flag}\n{USAGE}"),
            _ if data_dir.is_none() => data_dir = Some(PathBuf::from(arg)),
            _ => bail!("one data folder only\n{USAGE}"),
        }
    }
    Ok(RunnerArgs {
        data_dir: data_dir.with_context(|| format!("no data folder\n{USAGE}"))?,
        port,
        domain,
        launcher_url,
        authorization_url,
    })
}

/// The server's configuration as a release host app, reading
/// `shared_config`, builds it for a new server, but for its domain, relay and
/// CA, over `runner_args.data_dir`.
fn server_config(
    shared_config: &serde_json::Value,
    runner_args: &RunnerArgs,
) -> anyhow::Result<WildflowerServerConfig> {
    let host_app_client_scopes = shared_config["host_app_client_scopes"]
        .as_str()
        .context("tauri-shared-config.json's host_app_client_scopes")?
        .split_whitespace()
        .map(str::to_owned)
        .collect();
    Ok(WildflowerServerConfig {
        runtime: ServerRuntimeConfig {
            server_dir: runner_args.data_dir.clone(),
        },
        search_parameter_data_dir: PathBuf::from(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../fhir-r4-rust/assets"
        )),
        launcher_base: LauncherBase::parse(runner_args.launcher_url.as_str())?,
        authorization_app_base: AuthorizationAppBase::parse(
            runner_args.authorization_url.as_str(),
        )?,
        launcher_url: runner_args.launcher_url.clone(),
        authorization_url: runner_args.authorization_url.clone(),
        host_app_client_scopes,
        // A relay nothing listens at: the tunnel dials and retries in the
        // background, and the reachability monitor never reaches the domain.
        relay_settings: wildflowerhealthio_tunnel::RelaySettings {
            remote_addr: "127.0.0.1:9".to_owned(),
            token: "loopback-tunnel-token".to_owned(),
            public_key: "24cva5FBfzidZjaSQl4dyqGfuzDspKWe+koxXAVIQkM=".to_owned(),
            service_name: "loopback".to_owned(),
        },
        domain: runner_args.domain.clone(),
        device_certificate: DeviceCertificateConfig {
            certificate_authority: CERTIFICATE_AUTHORITY,
            certificate_dir: runner_args.data_dir.join("certificates"),
            acme_account_dir: runner_args.data_dir.join("acme-account"),
        },
    })
}

/// Host channels whose receivers are dropped.
fn observers() -> ServerObservers {
    ServerObservers {
        server_health_tx: watch::channel(None).0,
        tunnel_state_tx: watch::channel(None).0,
        certificate_tx: watch::channel(None).0,
        pending_consent_tx: watch::channel(None).0,
    }
}

/// The PEM of the certificate cached for `domain` in `certificate_dir`, as
/// rustls-acme caches the one it orders. With none cached, a self-signed one
/// valid for years is cached first.
async fn certificate_pem_cached_for(
    domain: &str,
    certificate_dir: &Path,
) -> anyhow::Result<String> {
    let cache = DirCache::new(certificate_dir);
    let domains = [domain.to_owned()];
    let directory_url = CERTIFICATE_AUTHORITY.directory_url();
    let cache_entry = match cache.load_cert(&domains, directory_url.as_str()).await? {
        Some(cache_entry) => cache_entry,
        None => {
            let key_pair = rcgen::KeyPair::generate_for(&rcgen::PKCS_ECDSA_P256_SHA256)?;
            let mut params = rcgen::CertificateParams::new(vec![domain.to_owned()])?;
            params.not_after = rcgen::date_time_ymd(2099, 1, 1);
            let certificate = params.self_signed(&key_pair)?;
            let cache_entry = [key_pair.serialize_pem(), certificate.pem()].concat();
            cache
                .store_cert(&domains, directory_url.as_str(), cache_entry.as_bytes())
                .await?;
            cache_entry.into_bytes()
        }
    };
    // The entry is the key's PEM, then the certificate's.
    Ok(pem::parse_many(cache_entry)?
        .iter()
        .filter(|section| section.tag() == "CERTIFICATE")
        .map(pem::encode)
        .collect())
}

/// The base64 SHA-256 of the public key of `certificate_pem`'s first
/// certificate: the value Chromium's `--ignore-certificate-errors-spki-list`
/// takes.
fn public_key_hash_of(certificate_pem: &str) -> anyhow::Result<String> {
    let certificate_der = pem::parse(certificate_pem)?.into_contents();
    let (_, certificate) = x509_parser::parse_x509_certificate(&certificate_der)?;
    Ok(base64::engine::general_purpose::STANDARD
        .encode(Sha256::digest(certificate.public_key().raw)))
}

/// Hand `visitor`'s connection to the tunnel listener as the relay does:
/// behind a PROXY header naming the visitor's address and the address it
/// connected to.
async fn hand_over(
    tunnel_stream_tx: &mpsc::Sender<TunnelStream>,
    visitor: TcpStream,
) -> anyhow::Result<()> {
    let proxy_header = wildflowerhealthio_rathole_settings::proxy_header::proxy_header(
        visitor.peer_addr()?,
        visitor.local_addr()?,
    )?;
    let (visitor_reader, visitor_writer) = visitor.into_split();
    let tunnel_stream = tokio::io::join(
        Cursor::new(proxy_header).chain(visitor_reader),
        visitor_writer,
    );
    tunnel_stream_tx
        .send(Box::new(tunnel_stream))
        .await
        .context("the tunnel listener takes no more connections")
}

/// A message each time Enter is pressed, read on a thread of its own, since
/// stdin blocks.
fn enter_presses() -> mpsc::Receiver<()> {
    let (enter_tx, enter_rx) = mpsc::channel(1);
    std::thread::spawn(move || {
        for _ in std::io::stdin().lock().lines() {
            if enter_tx.blocking_send(()).is_err() {
                break;
            }
        }
    });
    enter_rx
}

/// The Owner's same-device sign-in, as the host's Authorization button opens
/// it: a code the host mints signs a browser in, which goes on to the
/// Authorization app pointed at the server.
struct OwnerSignInLinks<'a> {
    origin: &'a Url,
    authorization_url: &'a Url,
    sign_in_code_minter: &'a SameDeviceSignInCodeMinter,
}

impl OwnerSignInLinks<'_> {
    /// Mint a sign-in code and print the link that redeems it.
    fn print_link(&self) {
        let mut next = self.authorization_url.clone();
        next.query_pairs_mut()
            .append_pair("iss", &origin_string(self.origin));
        let mut link = self
            .origin
            .join("/oauth/sign-in")
            .expect("an absolute path joined to an origin is a URL");
        link.query_pairs_mut()
            .append_pair("code", self.sign_in_code_minter.mint().as_str())
            .append_pair("next", next.as_str());
        println!("Owner sign-in, for 60 seconds and one browser (Enter mints another):");
        println!("  {link}");
    }
}
