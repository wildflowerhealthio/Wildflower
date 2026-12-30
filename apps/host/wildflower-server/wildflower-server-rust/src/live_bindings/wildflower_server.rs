//! The server's composition: [`set_up`] opens the server's databases, sets up
//! every server slice, joins them through [`crate::adapters`], wraps them in
//! the [`crate::http`] layers and opens the tunnel listener;
//! [`WildflowerServer`] serves the result on it. The server listens nowhere
//! else: it is reached only through its tunnel, at `https://<domain>`.

use std::future::IntoFuture;
use std::sync::Arc;

use anyhow::Context;
use axum::Router;
use helios_auth::SessionStore;
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use wildflowerhealthio_apps::ports::LaunchContextMinter;
use wildflowerhealthio_apps::{setup_apps, AppsConfig};
use wildflowerhealthio_authorization_server::{
    authorization_server_auth_middleware, setup_authorization_server, AuthorizationServerConfig,
    PendingConsentWatcher, SameDeviceSignInCode, SameDeviceSignInCodeMinter,
};
use wildflowerhealthio_fhir_r4::{setup_fhir_r4, ui_login_config, BulkExportWorker, FhirR4Config};
use wildflowerhealthio_tunnel::{TunnelDaemon, TunnelStream};

use crate::adapters::access_token_verifier::AuthorizationServerAccessTokenVerifier;
use crate::adapters::acme_certificate::{RunningCertificate, RunningCertificateControl};
use crate::adapters::authorization_start_limit::AuthorizationStartLimit;
use crate::adapters::health_probe::ReqwestHealthProbe;
use crate::adapters::launch_context_minter::AuthorizationServerLaunchContextMinter;
use crate::domain::reachability_monitor::ReachabilityMonitor;
use crate::http::health::ServerHealthChecks;
use crate::http::middleware::cors::api_cors_layer;
use crate::http::middleware::forwarded_request_layer;
use crate::http::middleware::session_cookie_bearer::present_session_cookie_bearers;
use crate::http::middleware::tunnel_front::refuse_misdirected_requests;
use crate::http::tunnel_listener::tls::TunnelTlsAcceptor;
use crate::http::tunnel_listener::{TunnelListener, TunnelVisitor};
use crate::http::{not_found, root_fallback};
use crate::{ServerObservers, WildflowerServerConfig};

// Filenames of the server's SQLite databases in its folder. These
// are the single source of truth for each database's on-disk name: the slice
// that opens it AND the data-management catalogue (`/databases`) reference the
// same const, so adding or renaming a database is one edit here. The server owns
// these names — `databases-rust` has no built-in knowledge of them.
const HEALTH_DATA_DB: &str = "health-data.sqlite";
const WILDFLOWER_DB: &str = "wildflower.sqlite";
/// The folder, beside the health data, that the FHIR API's bulk `$export`
/// stages each job's files in until they're downloaded and expire.
const FHIR_EXPORTS_DIR: &str = "fhir-exports";
/// The `client_id` of the FHIR server's web UI (`helios-ui`): the authorization server seeds
/// the client under it and `fhir-r4-rust` signs the UI's users in as it.
const FHIR_UI_CLIENT_ID: &str = "5ea43272eba5e825c50de39032f96bf0";

/// How many visitor streams the tunnel may hand over before the tunnel
/// listener takes them. Past this, the tunnel waits.
const TUNNEL_STREAM_BACKLOG: usize = 64;

/// A composed server with its tunnel listener, ready to
/// [`serve`](Self::serve).
pub struct WildflowerServer {
    /// The visitor streams the tunnel hands over.
    tunnel_listener: TunnelListener,
    /// What the tunnel listener serves: the API behind the tunnel front.
    tunnel_router: Router,
    /// A sender onto the tunnel listener, for
    /// [`tunnel_stream_tx`](Self::tunnel_stream_tx).
    #[cfg(feature = "test-support")]
    tunnel_stream_tx: mpsc::Sender<TunnelStream>,
    /// The tunnel's supervisor, which dials the relay until it's dropped. The
    /// server holds it so the tunnel runs for exactly as long as the server
    /// does.
    tunnel_daemon: TunnelDaemon,
    /// The monitor probing the server's `/health` through its public origin,
    /// which stops when it's dropped. Held for the same reason.
    reachability_monitor: ReachabilityMonitor,
    /// Mints the SMART App Launch `launch` values this server's
    /// `/oauth/authorize` consumes.
    launch_context_minter: wildflowerhealthio_authorization_server::LaunchContextMinter,
    /// Mints the one-time codes this server's `/oauth/sign-in` signs a
    /// browser in as the Owner with.
    same_device_sign_in_code_minter: SameDeviceSignInCodeMinter,
    /// Waits for a pending consent of this server's to be decided or expire.
    pending_consent_watcher: PendingConsentWatcher,
    /// The tunnel listener's certificate, ordered and renewed until it's
    /// dropped. Held for the same reason.
    running_certificate: RunningCertificate,
    /// Runs the FHIR API's bulk `$export` jobs and deletes expired ones, for
    /// as long as the server serves.
    bulk_export_worker: BulkExportWorker,
}

impl WildflowerServer {
    /// A handle that mints a SMART App Launch `launch` value for an OAuth
    /// client of this server, for the host to launch an app with. Clone it
    /// before [`serve`](Self::serve); it mints for as long as the server's
    /// database is open.
    #[must_use]
    pub fn launch_context_minter(
        &self,
    ) -> wildflowerhealthio_authorization_server::LaunchContextMinter {
        self.launch_context_minter.clone()
    }

    /// A handle that mints a one-time same-device sign-in code, for the host to
    /// open `https://<domain>/oauth/sign-in?code=…&next=…` in a browser and so
    /// sign that browser in as the Owner. Clone it before
    /// [`serve`](Self::serve); a code is kept in memory only, so it works for
    /// as long as this run serves.
    #[must_use]
    pub fn same_device_sign_in_code_minter(&self) -> SameDeviceSignInCodeMinter {
        self.same_device_sign_in_code_minter.clone()
    }

    /// A handle that waits for a pending consent of this server's to be
    /// decided or expire, for the host to close the page it opened the
    /// request at. Clone it before [`serve`](Self::serve); it watches for as
    /// long as this run serves.
    #[must_use]
    pub fn pending_consent_watcher(&self) -> PendingConsentWatcher {
        self.pending_consent_watcher.clone()
    }

    /// A handle to the host's control of the server's certificate: restart
    /// its ordering, ordering if needed or forced (see
    /// [`RunningCertificateControl`]). Clone it before [`serve`](Self::serve);
    /// it controls the certificate for as long as this run serves.
    #[must_use]
    pub fn certificate_control(&self) -> RunningCertificateControl {
        self.running_certificate.control()
    }

    /// A sender onto the tunnel listener, as the tunnel holds: each stream
    /// sent is served as a visitor's connection through the tunnel. Test
    /// support only (the `test-support` feature).
    #[cfg(feature = "test-support")]
    #[must_use]
    pub fn tunnel_stream_tx(&self) -> mpsc::Sender<TunnelStream> {
        self.tunnel_stream_tx.clone()
    }

    /// Serve the composed API on the tunnel listener, and run the FHIR API's
    /// bulk-export jobs, until `shutdown` is cancelled. Cancelling stops the
    /// listener accepting connections and hands a running export job back,
    /// and the call returns `Ok` once the open connections close and the
    /// export worker stops. The tunnel, the reachability monitor and the
    /// certificate's ordering and renewal stop when the call returns.
    ///
    /// # Errors
    ///
    /// Returns an error if serving fails.
    pub async fn serve(self, shutdown: CancellationToken) -> anyhow::Result<()> {
        let Self {
            tunnel_listener,
            tunnel_router,
            tunnel_daemon,
            reachability_monitor,
            running_certificate,
            bulk_export_worker,
            // The launch context and sign-in code minters, the pending consent
            // watcher, and the `test-support` feature's `tunnel_stream_tx`.
            // The certificate control handed out stops working once
            // `running_certificate` drops.
            ..
        } = self;
        let tunnel = axum::serve(
            tunnel_listener,
            tunnel_router.into_make_service_with_connect_info::<TunnelVisitor>(),
        )
        .with_graceful_shutdown(shutdown.clone().cancelled_owned());
        let bulk_export = async {
            bulk_export_worker.run(shutdown).await;
            Ok(())
        };
        tokio::try_join!(tunnel.into_future(), bulk_export)?;
        drop(reachability_monitor);
        drop(tunnel_daemon);
        drop(running_certificate);
        Ok(())
    }
}

/// Set up every server slice over the host's databases and open the tunnel
/// listener, ready to [`serve`](WildflowerServer::serve).
///
/// `config` is what the host derived at build time or from its paths;
/// `observers` carries the channels the host watches the server through;
/// `open_views_sign_in_codes` are the sign-in codes of the host's launch
/// views still open on the server, whose Owner sessions the start keeps while
/// it ends every other same-device session (see
/// [`setup_authorization_server`]).
///
/// # Errors
///
/// Returns an error if the server's domain doesn't name an origin, the
/// server's folder or a certificate key folder can't be created, a scheduled
/// database deletion can't be applied, a database or store can't be opened,
/// a slice's setup fails, or the Owner `Person` can't be stored.
///
/// # Remarks
///
/// Slices spawn background tasks (the tunnel supervisor, the reachability
/// monitor, the certificate's ordering and renewal, the authorization server's
/// sweeps) onto the runtime that runs this future. They are not tied to the
/// shutdown token: the tunnel supervisor, the reachability monitor and the
/// certificate stop when the returned [`WildflowerServer`] is
/// dropped (at the latest when [`serve`](WildflowerServer::serve) returns), the
/// rest when that runtime shuts down.
pub async fn set_up(
    config: WildflowerServerConfig,
    observers: ServerObservers,
    open_views_sign_in_codes: &[SameDeviceSignInCode],
) -> anyhow::Result<WildflowerServer> {
    let WildflowerServerConfig {
        runtime,
        search_parameter_data_dir,
        launcher_base,
        authorization_app_base,
        launcher_url,
        authorization_url,
        host_app_client_scopes,
        relay_settings,
        domain,
        device_certificate,
    } = config;

    // The server's public origin, from its domain: what HFS's links and every app
    // launch name, and every token's `iss` and `aud`. It doesn't change while the
    // server runs.
    let public_origin = wildflowerhealthio_tunnel::public_origin_url(&domain)
        .context("the server's domain doesn't name an origin")?;

    // The server's folder holds its databases, and a server added since the
    // last start has none yet.
    std::fs::create_dir_all(&runtime.server_dir).with_context(|| {
        format!(
            "failed to create the server's folder {}",
            runtime.server_dir.display()
        )
    })?;

    // Apply any deletions the Owner scheduled from the data-management screen
    // BEFORE opening the databases below: the `/databases` DELETE can't remove a
    // file the owning slice holds open, so it drops a marker that we purge here,
    // while nothing has the file open yet.
    apply_scheduled_deletions(&runtime.server_dir)?;

    let fhir_r4_config = FhirR4Config {
        log_level: "debug".to_string(),
        db_file_path: runtime.server_dir.join(HEALTH_DATA_DB),
        bulk_export_dir: runtime.server_dir.join(FHIR_EXPORTS_DIR),
        search_parameter_data_dir,
        public_origin: public_origin.clone(),
        authorization_app_base: authorization_app_base.clone(),
    };
    let authorization_server_config = AuthorizationServerConfig {
        server_origin: public_origin.clone(),
        host_app_client_scopes,
        fhir_ui_client_id: FHIR_UI_CLIENT_ID.to_string(),
        launcher_base: launcher_base.clone(),
        authorization_app_base,
        launcher_url,
        authorization_url,
    };

    // One shared SQLite database for all persistence-rust-backed slices; each
    // runs its own namespaced migrations on it. (The FHIR store is managed
    // separately by helios-persistence.)
    let db_path = runtime.server_dir.join(WILDFLOWER_DB);
    let db = wildflowerhealthio_persistence::Connection::open(&db_path)
        .context("failed to open shared database")?;

    // One shared token-revocation store on that same connection, built BEFORE
    // both setups and threaded into each: the authorization server's auth gate runs the full
    // revocation check (denylist + subject epoch) through it, and HFS reads the
    // per-jti denylist through it (defense-in-depth behind the gate). One store,
    // two enforcement points. See #269.
    let revocation_store = wildflowerhealthio_token_revocation::RevocationStore::new(db.clone())
        .context("failed to open token-revocation store")?;

    // The FHIR web UI's signed-in sessions, shared by HFS (its login and
    // REST auth) and the cookie→bearer layer in front of the gates.
    let ui_sessions = Arc::new(SessionStore::new(ui_login_config(
        &public_origin,
        FHIR_UI_CLIENT_ID,
    )));

    // The app-wide diesel r2d2 pool, built once here on the same database file
    // `db` serves the other slices from and shared (cheap `Arc` clone) across
    // every diesel-backed slice — the authorization server OAuth surface, the apps
    // surface and the request log's `/requests` surface all run over it rather
    // than each opening their own. Its connections are NOT
    // synchronized with the `Arc<Mutex<rusqlite::Connection>>` the other slices
    // write through: an accepted single-writer file-lock contention trade-off,
    // ridden out by a shared `busy_timeout`. This is where that trade-off is
    // accepted — see docs/Persistence/Shared Diesel Pool Explanation.md.
    //
    // Built BEFORE `setup_authorization_server` because the grant store now rides
    // this pool too (its diesel migrations run when the store is constructed).
    let diesel_pool = wildflowerhealthio_persistence::open_pool(&db_path)
        .context("failed to open diesel db pool")?;

    // DEBUG BUILDS ONLY: the `…-dev` app rows pointing at the first-party apps'
    // vite dev servers, plus their matching OAuth clients. The first-party apps
    // ship as rows served from https://wildflowerhealth.io, which is the
    // wrong target while developing them — these siblings launch
    // `http://localhost:<vite port>/` instead. They are a runtime seed rather than
    // a migration precisely so they cannot exist in a release database (a
    // migration runs unconditionally); both the seeds and this call site are
    // `cfg(debug_assertions)`, so release builds contain no code that writes them.
    // Best-effort: a failure only costs the dev tiles, never startup.
    #[cfg(debug_assertions)]
    {
        if let Err(error) = wildflowerhealthio_apps::seed_dev_apps(diesel_pool.clone()) {
            tracing::warn!("failed to seed dev app rows: {error:#}");
        }
        if let Err(error) =
            wildflowerhealthio_authorization_server::seed_dev_app_clients(diesel_pool.clone())
        {
            tracing::warn!("failed to seed dev app OAuth clients: {error:#}");
        }
    }

    // `setup_authorization_server` publishes its newest pending consent on the
    // host's channel. Starting an authorization request raises the Owner's
    // popup, so tunnel visitors may start them only so fast, each and all
    // together (see `authorization_start_limit`); the authorization server's
    // limit on the routes that start one asks it, inside the
    // forwarded-request report, so a `429` is reported.
    let authorization_server = setup_authorization_server(
        diesel_pool.clone(),
        revocation_store,
        &authorization_server_config,
        observers.pending_consent_tx,
        Arc::new(AuthorizationStartLimit::new()),
        open_views_sign_in_codes,
    )
    .context("failed to set up the authorization server")?;

    // The FHIR API carries discovery docs (metadata, SMART well-known) that a
    // client fetches before it holds a token, so those paths are exempted from
    // the bearer gate; every other FHIR path still requires a token. The web
    // UI's pages sit outside the gate (see `setup_fhir_r4`). The router serves
    // at the root through the fallback below, not as merged routes.
    let fhir_routers = setup_fhir_r4(
        &fhir_r4_config,
        // HFS-enforced auth: every FHIR request must carry a Bearer JWT the
        // authorization server's own verifier accepts, run in process — its
        // `iss` and `aud` the server's origin, and not revoked — checked by
        // both its gate and HFS.
        Some(Arc::new(AuthorizationServerAccessTokenVerifier {
            verifier: authorization_server.in_process_token_verifier.clone(),
        })),
        ui_sessions.clone(),
        authorization_server_auth_middleware(
            authorization_server.state.clone(),
            wildflowerhealthio_fhir_r4::UNAUTHENTICATED_FHIR_PATHS,
        ),
    )
    .context("failed to set up FHIR R4 router")?;
    // The Owner `Person` that app state names as its subject (see "The Owner
    // `Person`" in fhir-r4-rust's Capability Statement) is in the store
    // before the first request is served.
    fhir_routers
        .ensure_owner_person()
        .await
        .context("failed to ensure the Owner Person")?;

    let authorization_server_auth_layer =
        authorization_server_auth_middleware(authorization_server.state.clone(), &[]);

    let gated_ohif_server =
        wildflowerhealthio_ohif_server::setup_ohif_server(fhir_routers.raw_hfs_router)
            .layer(authorization_server_auth_layer.clone());

    // The tunnel dials the relay from the server's record for as long as the
    // server runs, handing each visitor's stream, in process, to the tunnel
    // listener, and publishes where its connection stands on the host's
    // channel, which `/health` reads too; it has no HTTP surface.
    let (tunnel_stream_tx, tunnel_stream_rx) = mpsc::channel::<TunnelStream>(TUNNEL_STREAM_BACKLOG);
    let tunnel_config = wildflowerhealthio_tunnel::TunnelConfig {
        tunnel_stream_tx,
        relay_settings,
    };
    let tunnel_state_rx = observers.tunnel_state_tx.subscribe();
    let reachability_tunnel_state_rx = observers.tunnel_state_tx.subscribe();
    let tunnel_daemon =
        wildflowerhealthio_tunnel::setup_tunnel(&tunnel_config, observers.tunnel_state_tx);
    // The tunnel listener's certificate for the server's domain: a cached one
    // when it is still valid, otherwise ordered now, over TLS-ALPN-01
    // handshakes that arrive through the tunnel; renewed while the server
    // runs. A failed order is retried by rustls-acme, and the server keeps
    // running meanwhile: its tunnel handshakes fail until a certificate is
    // deployed. Its key folders, readable by this user only, are created
    // first; one that can't be fails the setup. It publishes its state on the
    // host's channel, and records each new certificate in the server's
    // certificate history.
    let running_certificate =
        RunningCertificate::start(&domain, &device_certificate, observers.certificate_tx)?;
    let tunnel_tls_acceptor = TunnelTlsAcceptor::new(&domain, running_certificate.resolver());
    #[cfg(feature = "test-support")]
    let tunnel_stream_tx = tunnel_config.tunnel_stream_tx;
    // Whether a remote app can reach the server: once the tunnel is
    // connected, the monitor GETs the server's own `/health` (mounted below)
    // through the public origin, so the request goes out to the relay and back
    // down the tunnel, and publishes the answer on the host's channel, which
    // outlives this server.
    let reachability_monitor = ReachabilityMonitor::spawn(
        Arc::new(ReqwestHealthProbe::new()),
        public_origin
            .join("health")
            .context("the server's public origin has no /health")?,
        reachability_tunnel_state_rx,
        observers.server_health_tx,
    );

    // The `/requests` surface: the request log the forwarded-request report
    // (below) feeds, over the same diesel pool. Scope-gated on
    // `wildflower/RequestLog.r` behind the bearer gate.
    let request_log = wildflowerhealthio_request_log::setup_request_log(diesel_pool.clone())
        .context("failed to set up the request log")?;
    let gated_request_log = request_log
        .router
        .layer(authorization_server_auth_layer.clone());

    // The apps surface, behind the authorization server bearer gate (`gated_apps`, below).
    // `GET /apps` (list), the admin surface (`POST /apps`,
    // `GET`/`PUT`/`DELETE /apps/{id}`), and `PUT /home-screen` are scope-gated on
    // `wildflower/Apps.*`. The launch route `POST /apps/{id}` is scope-gated on the
    // `wildflower/launch` umbrella alone: a SMART app's code is bounded at its
    // own `/oauth/authorize`, by the launching browser's session.
    // Every launch resolves `{origin}` to the server's public origin.
    let apps_config = AppsConfig {
        public_origin: public_origin.clone(),
    };
    // A SMART app's launch URL carries a `launch` value minted through
    // the authorization server, which its `/oauth/authorize` then consumes.
    let launch_context_minter: Arc<dyn LaunchContextMinter> =
        Arc::new(AuthorizationServerLaunchContextMinter {
            launch_context_minter: authorization_server.launch_context_minter.clone(),
        });

    let apps = setup_apps(diesel_pool.clone(), &apps_config, launch_context_minter)
        .context("failed to set up apps")?;
    // The bearer gate gives every `Scoped<…>` extractor the caller's scope claims,
    // the launch's `Scoped<AppLauncher>` included.
    let gated_apps = apps.router.layer(authorization_server_auth_layer.clone());

    // The server's `/health`: the shared database pool and the tunnel's
    // state, checked in-process on each request.
    let health_checks = ServerHealthChecks {
        wildflower_db: diesel_pool,
        tunnel_state_rx,
    };

    // The data-management surface (`/databases`): export + delete the server's
    // SQLite databases. It owns no store — it works at the file level on the
    // folder the databases above live in — so the server passes the
    // directory plus the catalogue (the slice has no built-in knowledge of which
    // databases exist; the user-facing strings live here). Authenticated behind
    // the authorization server bearer gate, then authorized per database (NOT a blanket
    // owner gate):
    // Each database's export/delete is gated by the scope matching the *kind* of
    // data it holds (server policy — the slice enforces whatever scope we name
    // here): the FHIR clinical database by the SMART FHIR `system/*` grammar, the
    // app-data database by the Wildflower `wildflower/*` grammar. An owner token
    // (`system/*.cruds` + `wildflower/*.cruds`) covers both; a narrower token can
    // export only what it can read. The scopes are built from `scopes-rust`'s
    // typed constructors (tested there) rather than parsed from strings, so a
    // typo is a compile error, never a silent `Unknown` scope.
    let databases_config = wildflowerhealthio_databases::DatabasesConfig {
        data_dir: runtime.server_dir.clone(),
        databases: vec![
            wildflowerhealthio_databases::DatabaseDescriptor {
                id: HEALTH_DATA_DB.to_owned(),
                label: "Health data".to_owned(),
                description:
                    "Your FHIR clinical records — patients, observations, and the rest of your chart."
                        .to_owned(),
                read_scope: wildflowerhealthio_scopes::Scope::fhir_system_all(wildflowerhealthio_scopes::Permission::READ_SEARCH),
                delete_scope: wildflowerhealthio_scopes::Scope::fhir_system_all(wildflowerhealthio_scopes::Permission::DELETE),
            },
            wildflowerhealthio_databases::DatabaseDescriptor {
                id: WILDFLOWER_DB.to_owned(),
                label: "Wildflower app data".to_owned(),
                description: "App state — access grants and the apps catalogue."
                    .to_owned(),
                read_scope: wildflowerhealthio_scopes::Scope::wildflower_all(wildflowerhealthio_scopes::Permission::READ),
                delete_scope: wildflowerhealthio_scopes::Scope::wildflower_all(wildflowerhealthio_scopes::Permission::DELETE),
            },
        ],
    };
    let gated_databases = wildflowerhealthio_databases::setup_databases(&databases_config)
        .layer(authorization_server_auth_layer);

    // Every slice's routes, gated per slice, composed once. The tunnel
    // listener's layers go on top of this, below.
    let inner_router = Router::new()
        .merge(authorization_server.router)
        .merge(gated_ohif_server)
        .merge(gated_request_log)
        // `/health`: the draft-06 health report of the server's checks,
        // which the reachability monitor round-trips through the relay.
        // Ungated so the monitor (and any external uptime check) needs no
        // bearer token; the report says pass, warn or fail and nothing more.
        .merge(
            wildflowerhealthio_shared_structures::health_check::health_router(Arc::new(
                health_checks,
            )),
        )
        .merge(gated_apps)
        .merge(gated_databases)
        // No slice claimed the route: the FHIR API when the request is FHIR's,
        // else `404`, pointing a browser at the hosted launcher (the server
        // serves no UI of its own). See `root_fallback.rs` and `not_found.rs`.
        .fallback_service(root_fallback::fallback(
            fhir_routers.augmented_fhir_r4_router,
            Arc::new(not_found::NotFoundConfig {
                launcher_base,
                server_origin: wildflowerhealthio_shared_structures::origin_string(&public_origin),
            }),
        ));

    // A browser on the server's own pages carries a session cookie and no
    // `Authorization`: the browser session's, which `/oauth/sign-in` set, or the
    // FHIR web UI's. A live session's bearer is presented ahead of every gate,
    // the UI's winning when both are sent; an ended browser session is
    // skipped and its cookie cleared; and a write carrying either cookie from
    // another origin is refused, before the UI's routes too
    // (`session_cookie_bearer`). The token's scopes decide what it reaches, so
    // no route is singled out.
    let inner_router = present_session_cookie_bearers(
        inner_router,
        authorization_server.state.clone(),
        ui_sessions,
        &public_origin,
    );

    // Every forwarded request is reported to the request log once its response
    // is ready.
    let forwarded_request_report = axum::middleware::from_fn_with_state(
        request_log.forwarded_request_tx,
        forwarded_request_layer::report_forwarded_request,
    );

    // The tunnel listener's router: the inner router behind the
    // forwarded-request report, the tunnel front and CORS, innermost first.
    let tunnel_router = inner_router
        .layer(forwarded_request_report)
        // Hold the request to the server's domain (see
        // `refuse_misdirected_requests`); every layer and handler inside
        // serves it at the public origin. A misdirected request's `421` is
        // not reported.
        .layer(axum::middleware::from_fn_with_state(
            public_origin,
            refuse_misdirected_requests,
        ))
        // Outermost, so a remote app can read even the front's `421`. Every
        // app's page is served from another origin (the hosted launcher, an
        // app's own), so its fetches are cross-origin: the API imposes no CORS
        // restriction beyond refusing credentials (see `api_cors_layer`), and
        // auth rides the bearer header. A preflight is answered here, before
        // the front, and isn't reported.
        .layer(api_cors_layer());

    Ok(WildflowerServer {
        tunnel_listener: TunnelListener::new(tunnel_stream_rx, tunnel_tls_acceptor),
        tunnel_router,
        #[cfg(feature = "test-support")]
        tunnel_stream_tx,
        tunnel_daemon,
        reachability_monitor,
        launch_context_minter: authorization_server.launch_context_minter,
        same_device_sign_in_code_minter: authorization_server.same_device_sign_in_code_minter,
        pending_consent_watcher: authorization_server.pending_consent_watcher,
        running_certificate,
        bulk_export_worker: fhir_routers.bulk_export_worker,
    })
}

/// Remove the databases scheduled for deletion in `server_dir`, and with the
/// health data the exports made from it: the job records that let the export
/// worker remove them were in it. The exports go first and the marker last,
/// so a start that fails part-way leaves the deletion pending and the next
/// start does all of it. Runs before the FHIR API opens the folder.
fn apply_scheduled_deletions(server_dir: &std::path::Path) -> anyhow::Result<()> {
    if wildflowerhealthio_databases::is_deletion_pending(&server_dir.join(HEALTH_DATA_DB)) {
        remove_dir_if_present(&server_dir.join(FHIR_EXPORTS_DIR))
            .context("failed to remove the deleted health data's exports")?;
    }
    wildflowerhealthio_databases::purge_pending_deletions(server_dir)
        .context("failed to purge scheduled database deletions")
}

/// Remove `dir` and everything in it, treating "already gone" as success.
fn remove_dir_if_present(dir: &std::path::Path) -> std::io::Result<()> {
    match std::fs::remove_dir_all(dir) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A start whose exports removal fails keeps the health data's deletion
    /// pending, so the next start removes both.
    #[cfg(unix)]
    #[test]
    fn a_failed_exports_removal_is_retried_at_the_next_start() {
        use std::os::unix::fs::PermissionsExt;

        let server_dir = tempfile::tempdir().expect("temp server folder");
        let health_data = server_dir.path().join(HEALTH_DATA_DB);
        std::fs::write(&health_data, b"").expect("write the health data");
        std::fs::write(
            server_dir.path().join("health-data.sqlite.pending-delete"),
            b"",
        )
        .expect("write the marker");
        let job_dir = server_dir.path().join(FHIR_EXPORTS_DIR).join("default/job");
        std::fs::create_dir_all(&job_dir).expect("create a job folder");
        std::fs::write(job_dir.join("output-Patient-0-1.ndjson"), b"{}").expect("write a part");

        // A job folder whose entries can't be removed fails the exports removal.
        std::fs::set_permissions(&job_dir, std::fs::Permissions::from_mode(0o500))
            .expect("make the job folder read-only");
        let first_start = apply_scheduled_deletions(server_dir.path());
        std::fs::set_permissions(&job_dir, std::fs::Permissions::from_mode(0o700))
            .expect("make the job folder writable");

        assert!(first_start.is_err(), "the first start fails");
        assert!(
            wildflowerhealthio_databases::is_deletion_pending(&health_data),
            "the health data's deletion is still pending"
        );

        apply_scheduled_deletions(server_dir.path()).expect("the next start");

        assert!(!health_data.exists(), "the health data is removed");
        assert!(
            !server_dir.path().join(FHIR_EXPORTS_DIR).exists(),
            "the exports are removed"
        );
        assert!(
            !wildflowerhealthio_databases::is_deletion_pending(&health_data),
            "nothing is pending"
        );
    }
}
