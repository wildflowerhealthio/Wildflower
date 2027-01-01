//! [`TestAuthorizationServer`]: a server's authorization server over a temporary database, for
//! the commands' tests to mint through.

use std::sync::Arc;

use tokio::sync::watch;
use tower::ServiceExt as _;
use url::Url;
use wildflowerhealthio_authorization_server::domain::authorization_request::approval::Approval;
use wildflowerhealthio_authorization_server::domain::authorization_request::code::{
    CodeRequest, NewCodeRequestArgs,
};
use wildflowerhealthio_authorization_server::domain::authorization_request::RequestStatus;
use wildflowerhealthio_authorization_server::domain::grant_store::AuthorizationRequestsTx as _;
use wildflowerhealthio_authorization_server::{
    setup_authorization_server, standing_browser_session, AdmitEveryAuthorizationStart,
    AuthorizationServerConfig, AuthorizationServerState, GrantStore, LaunchContextMinter,
    OwnerPrompt, PendingConsentDenier, PendingConsentWatcher, SameDeviceSignInCodeMinter,
    SqliteGrantStore, BROWSER_SESSION_COOKIE,
};
use wildflowerhealthio_shared_structures::authorization_app::AuthorizationAppBase;
use wildflowerhealthio_shared_structures::launcher::LauncherBase;

/// The domain of the server the authorization server is for.
pub(crate) const DOMAIN: &str = "turing.relay.example.com";

/// The server's launcher, as its record and its authorization server have it.
pub(crate) const LAUNCHER: &str = "https://launcher.example/app?theme=dark";

/// The server's Authorization app, as its record and its authorization server
/// have it.
pub(crate) const AUTHORIZATION: &str = "https://authorization.example/app/?theme=dark";

/// An authorization server over a temporary database, the way a server's run sets one
/// up, with what the test reads it through.
pub(crate) struct TestAuthorizationServer {
    /// The authorization server's routes, which a launch's browser signs in
    /// at.
    router: axum::Router,
    /// Its state, which says whether a browser session stands.
    state: Arc<AuthorizationServerState>,
    pub(crate) launch_context_minter: LaunchContextMinter,
    pub(crate) same_device_sign_in_code_minter: SameDeviceSignInCodeMinter,
    pub(crate) pending_consent_watcher: PendingConsentWatcher,
    pub(crate) pending_consent_denier: PendingConsentDenier,
    _pending_consent_rx: watch::Receiver<Option<OwnerPrompt>>,
    database_dir: tempfile::TempDir,
}

impl TestAuthorizationServer {
    /// Follow `sign_in_url`, a launch's `/oauth/sign-in`, as the launch's
    /// browser does, returning the browser session token its cookie holds.
    pub(crate) async fn sign_in(&self, sign_in_url: &Url) -> String {
        self.try_sign_in(sign_in_url)
            .await
            .expect("the sign-in sets the browser session cookie")
    }

    /// Follow `sign_in_url` as [`sign_in`](Self::sign_in) does, returning
    /// the browser session token its cookie holds, or `None` when the
    /// sign-in is refused.
    pub(crate) async fn try_sign_in(&self, sign_in_url: &Url) -> Option<String> {
        let signed_in = self
            .router
            .clone()
            .oneshot(
                axum::http::Request::get(&sign_in_url[url::Position::BeforePath..])
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        if signed_in.status() != axum::http::StatusCode::SEE_OTHER {
            return None;
        }
        let set_cookie = signed_in
            .headers()
            .get(axum::http::header::SET_COOKIE)
            .expect("a sign-in sets the browser session cookie")
            .to_str()
            .unwrap();
        Some(
            set_cookie
                .strip_prefix(&format!("{BROWSER_SESSION_COOKIE}="))
                .and_then(|rest| rest.split(';').next())
                .expect("the browser session cookie")
                .to_owned(),
        )
    }

    /// Whether the browser session `session_token` holds stands: its cookie
    /// still signs the browser in.
    pub(crate) fn is_signed_in(&self, session_token: &str) -> bool {
        standing_browser_session(&self.state, session_token)
            .unwrap()
            .is_some()
    }

    /// How many launches the authorization server has minted.
    pub(crate) fn minted_launches(&self) -> i64 {
        wildflowerhealthio_persistence::Connection::open(
            &self.database_dir.path().join(DATABASE_FILE),
        )
        .unwrap()
        .lock()
        .query_row("SELECT COUNT(*) FROM launch_contexts", [], |row| row.get(0))
        .unwrap()
    }

    /// Park an app's authorization request under `id`, pending for five
    /// minutes, as `/oauth/authorize` would.
    pub(crate) fn park_consent(&self, id: &str) {
        self.insert_code_request(&pending_code_request(id));
    }

    /// Park an app's authorization request under `id`, as
    /// [`park_consent`](Self::park_consent) does, already approved.
    pub(crate) fn park_approved_consent(&self, id: &str) {
        let approval = Approval {
            granted_scopes: vec!["openid".to_owned()],
            patient: None,
        };
        self.insert_code_request(
            &pending_code_request(id)
                .to_approved(approval, chrono::Utc::now())
                .expect("a pending request approves"),
        );
    }

    /// The status of the authorization request `id`.
    pub(crate) fn consent_status(&self, id: &str) -> RequestStatus {
        self.store()
            .read(|tx| tx.code_request_by_id(id))
            .unwrap()
            .unwrap()
            .state
            .status()
    }

    /// Store `request` in the authorization server's database.
    fn insert_code_request(&self, request: &CodeRequest) {
        self.store()
            .write(|tx| tx.insert_code_request(request))
            .unwrap();
    }

    /// A store over the authorization server's database.
    fn store(&self) -> SqliteGrantStore {
        let pool = wildflowerhealthio_persistence::open_pool(
            &self.database_dir.path().join(DATABASE_FILE),
        )
        .unwrap();
        SqliteGrantStore::new(pool).unwrap()
    }
}

/// An app's authorization request `id`, pending for five minutes from now.
fn pending_code_request(id: &str) -> CodeRequest {
    CodeRequest::new(
        NewCodeRequestArgs {
            id: id.to_owned(),
            client_id: "lifting".to_owned(),
            requested_scopes: vec!["openid".to_owned()],
            ttl: chrono::Duration::minutes(5),
            redirect_uri: Url::parse("https://lifting.example/callback").unwrap(),
            code_challenge: "c".repeat(43),
            client_state: "state".to_owned(),
            sid: "requesting-browser".to_owned(),
            launch: None,
            launch_bound_patient: None,
            pre_approved_scopes: Vec::new(),
            decidable_in_requesting_browser: false,
            awaits_limited_page: false,
        },
        chrono::Utc::now(),
    )
}

/// The authorization server's database in its temporary folder.
const DATABASE_FILE: &str = "wildflower.sqlite";

pub(crate) fn test_authorization_server() -> TestAuthorizationServer {
    let database_dir = tempfile::tempdir().unwrap();
    let pool = wildflowerhealthio_persistence::open_pool(&database_dir.path().join(DATABASE_FILE))
        .unwrap();
    let revocation_store = wildflowerhealthio_token_revocation::RevocationStore::new(
        wildflowerhealthio_persistence::Connection::open_in_memory().unwrap(),
    )
    .unwrap();
    let (pending_consent_tx, pending_consent_rx) = watch::channel(None);
    let authorization_server = setup_authorization_server(
        pool,
        revocation_store,
        &AuthorizationServerConfig {
            server_origin: Url::parse(&format!("https://{DOMAIN}")).unwrap(),
            host_app_client_scopes:
                wildflowerhealthio_authorization_server::default_host_app_client_scopes(),
            fhir_ui_client_id: "fhir-ui-client".to_string(),
            launcher_base: LauncherBase::parse("https://launcher.test/launcher/").unwrap(),
            authorization_app_base: AuthorizationAppBase::parse(
                "https://authorization.test/authorization/",
            )
            .unwrap(),
            launcher_url: Url::parse(LAUNCHER).unwrap(),
            authorization_url: Url::parse(AUTHORIZATION).unwrap(),
        },
        pending_consent_tx,
        Arc::new(AdmitEveryAuthorizationStart),
        &[],
    )
    .unwrap();
    TestAuthorizationServer {
        router: authorization_server.router,
        state: authorization_server.state,
        launch_context_minter: authorization_server.launch_context_minter,
        same_device_sign_in_code_minter: authorization_server.same_device_sign_in_code_minter,
        pending_consent_watcher: authorization_server.pending_consent_watcher,
        pending_consent_denier: authorization_server.pending_consent_denier,
        _pending_consent_rx: pending_consent_rx,
        database_dir,
    }
}
