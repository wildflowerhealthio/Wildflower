//! Reset capability — behind `POST /authorization/resets`: start the server's
//! access over, at one of the two depths [`AccessReset`] names. One
//! capability for both resets, gated by every scope its parts are gated by
//! one at a time: `wildflower/Grant.d` (revoke a grant), `wildflower/Token.d`
//! (sign a client out), `wildflower/BrowserSession.d` (end a browser's
//! session) and `wildflower/Client.d` (delete a client). An Owner's token
//! covers them, and so do the Authorization app's scopes.

use std::sync::Arc;

use chrono::{DateTime, Utc};

use wildflowerhealthio_scopes::{Permission, Scope, WildflowerResource};

use crate::domain::access_reset::AccessReset;
use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::client::Client;
use crate::domain::grant_store::{
    AuthorizationCodesTx as _, AuthorizationRequestsTx as _, BrowserSessionsTx as _, ClientsTx,
    GrantsTx as _, LaunchContextsTx as _, RefreshTokensTx as _,
};
use crate::domain::host_ensured_client::HostEnsuredApps;
use crate::domain::GrantStore;
use crate::ports::{OwnerApproval, Revocation};
use crate::BROWSER_SESSION_CLIENT_ID;

/// The scopes gating [`AccessResetter`]: `wildflower/Grant.d`,
/// `wildflower/Token.d`, `wildflower/BrowserSession.d` and
/// `wildflower/Client.d`, every one required.
pub(crate) fn access_resetter_scopes() -> Vec<Scope> {
    vec![
        Scope::wildflower(WildflowerResource::Grant, Permission::DELETE),
        Scope::wildflower(WildflowerResource::Token, Permission::DELETE),
        Scope::wildflower(WildflowerResource::BrowserSession, Permission::DELETE),
        Scope::wildflower(WildflowerResource::Client, Permission::DELETE),
    ]
}

/// Start the server's access over — `POST /authorization/resets`.
pub(crate) struct AccessResetter<S: GrantStore> {
    /// The store every grant, request, session and client is in.
    store: S,
    /// The revocation store, whose per-subject epochs end every live access
    /// token.
    revocation: Arc<dyn Revocation>,
    /// The port that republishes the Owner prompt once the pending requests
    /// are gone.
    owner_approval: Arc<dyn OwnerApproval>,
    /// The apps the host is configured with, which
    /// [`AccessReset::ApprovalsAndApps`] sets the host-ensured clients back
    /// to, as boot does.
    host_ensured_apps: Arc<HostEnsuredApps>,
}

impl<S: GrantStore> AccessResetter<S> {
    /// Build the resetter over a store handle, the revocation port, the
    /// republish port and the host-ensured apps, all lifted from the state.
    pub(crate) fn new(
        store: S,
        revocation: Arc<dyn Revocation>,
        owner_approval: Arc<dyn OwnerApproval>,
        host_ensured_apps: Arc<HostEnsuredApps>,
    ) -> Self {
        AccessResetter {
            store,
            revocation,
            owner_approval,
            host_ensured_apps,
        }
    }

    /// Carry out `reset` at `now`, keeping `caller_sid`'s browser session.
    ///
    /// Ordered as deleting one client is
    /// ([`ClientsDeleter::delete`](super::ClientsDeleter::delete)), for every
    /// client at once:
    ///
    /// 1. move each client's revocation epoch, killing its live access
    ///    tokens: all but the browser-session client's, whose tokens are the
    ///    session cookies and end with their sessions' rows;
    /// 2. in one write scope, everything in the table in [`AccessReset`]:
    ///    delete every grant, authorization code, request of every flow and
    ///    launch context, expire every client's refresh-token families,
    ///    revoke every live browser session but `caller_sid`'s and forget
    ///    every limited-page acknowledgement; for
    ///    [`AccessReset::ApprovalsAndApps`], delete every client the reset
    ///    [`removes`](AccessReset::removes) and define the host-ensured ones
    ///    again ([`HostEnsuredApps::define_clients`]);
    /// 3. republish the Owner prompt, which may have named a deleted request;
    /// 4. move the epochs of every client the write saw again, for a token an
    ///    exchange that committed between the first move and the write minted
    ///    after it.
    ///
    /// A failure before the write commits changes nothing but the epochs. A
    /// failure after the first epoch move has already ended the caller's
    /// bearer, so the retry that finishes the reset comes after the caller
    /// signs in again.
    ///
    /// # Errors
    ///
    /// A store or revocation-store failure, after which the reset can be
    /// retried.
    pub(crate) fn reset(
        &self,
        reset: AccessReset,
        caller_sid: Option<&str>,
        now: DateTime<Utc>,
    ) -> Result<(), AuthorizationServerError> {
        let clients = self.store.read(|tx| tx.list_clients())?;
        self.revoke_live_access_tokens(&clients)?;
        let clients = self
            .store
            .write(|tx| -> Result<_, AuthorizationServerError> {
                let clients = tx.list_clients()?;
                for grant in tx.all_grants()? {
                    tx.delete_authorization_code_grant(grant.id())?;
                    tx.delete_device_grant(grant.id())?;
                }
                tx.delete_every_authorization_code()?;
                tx.delete_every_request()?;
                tx.delete_every_launch_context()?;
                for client in &clients {
                    tx.expire_refresh_token_families_for_client(&client.client_id, now)?;
                }
                for session in tx.live_browser_sessions(now)? {
                    if caller_sid != Some(session.sid.as_str()) {
                        tx.revoke_browser_session(&session.sid, now)?;
                    }
                }
                tx.forget_every_session_shortfall_acknowledgement()?;
                if reset == AccessReset::ApprovalsAndApps {
                    for client in clients.iter().filter(|client| reset.removes(client)) {
                        tx.delete_client(&client.client_id)?;
                    }
                    self.host_ensured_apps.define_clients(tx)?;
                }
                Ok(clients)
            })?;
        self.owner_approval.republish_active();
        self.revoke_live_access_tokens(&clients)
    }

    /// Move the revocation epoch of every one of `clients` but the
    /// browser-session client to now.
    fn revoke_live_access_tokens(
        &self,
        clients: &[Client],
    ) -> Result<(), AuthorizationServerError> {
        clients
            .iter()
            .filter(|client| client.client_id != BROWSER_SESSION_CLIENT_ID)
            .try_for_each(|client| {
                self.revocation
                    .revoke_subject_as_of_now(&client.client_id)
                    .map_err(|e| {
                        AuthorizationServerError::infrastructure(
                            "revoke_subject_as_of_now failed",
                            e,
                        )
                    })
            })
    }
}

#[cfg(test)]
mod tests {
    use chrono::Duration;
    use url::Url;
    use wildflowerhealthio_shared_structures::authorization_app::AuthorizationAppBase;
    use wildflowerhealthio_shared_structures::launcher::LauncherBase;

    use super::*;
    use crate::domain::authorization_code::AuthorizationCode;
    use crate::domain::authorization_request::session_widening::{
        NewSessionWideningRequestArgs, SessionWideningRequest,
    };
    use crate::domain::authorization_request::RequestStatus;
    use crate::domain::browser_session::BrowserSession;
    use crate::domain::client::RegistrationSource;
    use crate::domain::grant::{DeviceGrant, PatientLimit};
    use crate::domain::host_ensured_client::{
        AUTHORIZATION_APP_REFRESH_POLICY, AUTHORIZATION_APP_SCOPES, LAUNCHER_SCOPES,
    };
    use crate::domain::launch_context::LaunchContext;
    use crate::domain::refresh_token::{RefreshToken, RefreshTokenFamily};
    use crate::domain::test_fake::{
        client, code_grant, code_request, device_request, pairing_request, FakeGrantStore,
        RecordingOwnerApproval,
    };
    use crate::{
        AuthorizationServerConfig, AUTHORIZATION_APP_CLIENT_ID, LAUNCHER_CLIENT_ID,
        WILDFLOWER_HOST_APP_CLIENT_ID,
    };

    /// The instant `seconds` after the Unix epoch.
    fn at(seconds: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(seconds, 0).expect("in-range timestamp")
    }

    /// The server whose access every test resets: its launcher at
    /// `https://launcher.example/team/` and its Authorization app at
    /// `https://authorization.example/`.
    fn host_ensured_apps() -> Arc<HostEnsuredApps> {
        Arc::new(HostEnsuredApps::of(&server_config()))
    }

    /// The configuration of the server every test resets.
    fn server_config() -> AuthorizationServerConfig {
        AuthorizationServerConfig {
            server_origin: Url::parse("https://hopper.relay.example").expect("origin"),
            host_app_client_scopes: vec!["openid".to_owned()],
            fhir_ui_client_id: "fhir-ui".to_owned(),
            launcher_base: LauncherBase::parse("https://launcher.example/").expect("launcher base"),
            authorization_app_base: AuthorizationAppBase::parse("https://authorization.example/")
                .expect("authorization app base"),
            launcher_url: Url::parse("https://launcher.example/team/?theme=dark").expect("url"),
            authorization_url: Url::parse("https://authorization.example/").expect("url"),
        }
    }

    /// `client_id`'s fixture row, defined by the server.
    fn server_defined(client_id: &str) -> Client {
        Client {
            registration_source: RegistrationSource::ServerDefined,
            ..client(client_id, &["openid"])
        }
    }

    /// The Launcher's row as an Owner's approvals and a disable left it: a
    /// preview's redirect, a scope beyond the launcher's own, and a stamp.
    fn launcher_as_widened() -> Client {
        Client {
            redirect_uris: vec![Url::parse("https://preview.example/pr-7/").expect("url")],
            disabled_at: Some(at(1_000)),
            ..client(LAUNCHER_CLIENT_ID, &["openid", "patient/*.r"])
        }
    }

    /// The clients of the server every test resets: the host app's and the
    /// browser-session client (server-defined), the FHIR server UI's
    /// (server-defined), the Launcher's as widened, and an app trusted on
    /// first use and widened since. The Authorization app's has no row.
    fn seeded_clients() -> Vec<Client> {
        vec![
            server_defined(WILDFLOWER_HOST_APP_CLIENT_ID),
            server_defined(BROWSER_SESSION_CLIENT_ID),
            server_defined("fhir-ui"),
            launcher_as_widened(),
            client("app", &["openid", "patient/Observation.r"]),
        ]
    }

    /// The sessions a test seeds: the caller's, another browser's, a paired
    /// one, and one that already ended.
    struct Sessions {
        /// The session the caller's token was minted under.
        caller_session: BrowserSession,
        /// Another same-device session.
        other: BrowserSession,
        /// A paired browser's session.
        paired: BrowserSession,
        /// A session that expired, no longer live.
        ended: BrowserSession,
    }

    /// Everything a reset deletes or ends, held by `store`: a code grant and
    /// a device grant, a code request from a client no row holds, a device
    /// request, a browser pairing, a session widening, an authorization code,
    /// a launch bound to a client and one bound to none, a live refresh
    /// family, three live browser sessions and one ended, and a limited-page
    /// acknowledgement under two live sessions and the ended one.
    fn seed_access(store: &FakeGrantStore, now: DateTime<Utc>) -> Sessions {
        let mut tx = store.tx();
        for row in seeded_clients() {
            tx.upsert_client(&row).unwrap();
        }
        tx.create_authorization_code_grant(&code_grant("code-grant", "app"))
            .unwrap();
        tx.create_device_grant(&DeviceGrant {
            id: "device-grant".to_owned(),
            client_id: WILDFLOWER_HOST_APP_CLIENT_ID.to_owned(),
            scopes: vec!["openid".to_owned()],
            granted_at: at(1_000),
            last_used_at: None,
            patient_limit: PatientLimit::nobody(),
            device_name: "Watch".to_owned(),
        })
        .unwrap();
        tx.insert_code_request(&code_request(
            "code-request",
            RequestStatus::Pending,
            now + Duration::minutes(5),
        ))
        .unwrap();
        tx.insert_device_request(&device_request(
            "device-request",
            "ABCD-EFGH",
            RequestStatus::Pending,
        ))
        .unwrap();
        tx.insert_pairing_request(&pairing_request("pairing", "WXYZ-WXYZ", "Firefox"))
            .unwrap();
        let sessions = Sessions {
            caller_session: BrowserSession::new_same_device_session(
                vec![],
                Duration::hours(8),
                now,
            ),
            other: BrowserSession::new_same_device_session(vec![], Duration::hours(8), now),
            paired: BrowserSession::new_paired_session(
                "Firefox".to_owned(),
                vec![],
                Duration::hours(24),
                now,
            ),
            ended: BrowserSession::new_same_device_session(
                vec![],
                Duration::hours(1),
                now - Duration::hours(2),
            ),
        };
        for session in [
            &sessions.caller_session,
            &sessions.other,
            &sessions.paired,
            &sessions.ended,
        ] {
            tx.insert_browser_session(session).unwrap();
        }
        tx.insert_session_widening_request(&SessionWideningRequest::new(
            NewSessionWideningRequestArgs {
                id: "widening".to_owned(),
                sid: sessions.paired.sid.clone(),
                client_id: "app".to_owned(),
                browser_name: "Firefox".to_owned(),
                requested_scopes: vec!["patient/Observation.r".to_owned()],
                ttl: Duration::minutes(5),
            },
            now,
        ))
        .unwrap();
        tx.issue_authorization_code(&AuthorizationCode {
            code: "code".to_owned(),
            request_id: "code-request".to_owned(),
            client_id: "app".to_owned(),
            redirect_uri: client("app", &[]).redirect_uris[0].clone(),
            code_challenge: "challenge".to_owned(),
            granted_scopes: vec!["openid".to_owned()],
            patient: None,
            issued_at: now,
            expires_at: now + Duration::minutes(1),
            sid: sessions.caller_session.sid.clone(),
        })
        .unwrap();
        for launch in [
            LaunchContext::for_client("app-launch".to_owned(), "app", None, now),
            LaunchContext::for_server_launcher("any-client-launch".to_owned(), now),
        ] {
            tx.insert_launch_context(&launch).unwrap();
        }
        tx.insert_refresh_token_family_row(&RefreshTokenFamily {
            family_id: "family".to_owned(),
            client_id: "app".to_owned(),
            scopes: vec!["openid".to_owned()],
            patient: None,
            issued_at: now,
            expires_at: now + Duration::days(1),
            authorization_code_hash: None,
            grant_id: Some("code-grant".to_owned()),
            sid: None,
        })
        .unwrap();
        tx.insert_refresh_token(&RefreshToken {
            token_hash: "live".to_owned(),
            family_id: "family".to_owned(),
            issued_at: now,
            consumed_at: None,
        })
        .unwrap();
        for session in [&sessions.caller_session, &sessions.other, &sessions.ended] {
            tx.record_session_shortfall_acknowledgement(&session.sid, "app")
                .unwrap();
        }
        sessions
    }

    /// What a reset called out to, in order: each subject whose epoch it
    /// moved, by id, and [`REPUBLISHED`] for each republish of the Owner
    /// prompt.
    #[derive(Default)]
    struct CallsOut(std::sync::Mutex<Vec<String>>);

    /// The entry [`CallsOut`] records for a republish of the Owner prompt.
    const REPUBLISHED: &str = "republished";

    impl CallsOut {
        /// Record `call`.
        fn record(&self, call: &str) {
            self.0.lock().expect("lock").push(call.to_owned());
        }

        /// The calls recorded, subjects sorted within each run between
        /// republishes so the store's list order doesn't matter.
        fn in_order(&self) -> Vec<String> {
            let calls = self.0.lock().expect("lock").clone();
            let mut ordered = Vec::new();
            for run in calls.split(|call| call == REPUBLISHED) {
                if !ordered.is_empty() {
                    ordered.push(REPUBLISHED.to_owned());
                }
                let mut run = run.to_vec();
                run.sort();
                ordered.extend(run);
            }
            ordered
        }
    }

    impl Revocation for CallsOut {
        fn revoke_jti(
            &self,
            _jti: &str,
            _revoked_as_of: DateTime<Utc>,
            _token_expires_at: DateTime<Utc>,
            _reason: &str,
        ) -> Result<(), String> {
            unreachable!("a reset moves subjects' epochs")
        }

        fn revoke_subject_as_of_now(&self, subject: &str) -> Result<(), String> {
            self.record(subject);
            Ok(())
        }
    }

    impl OwnerApproval for CallsOut {
        fn republish_active(&self) {
            self.record(REPUBLISHED);
        }
    }

    /// A resetter over `store`, recording what it calls out to.
    fn resetter_over(store: &FakeGrantStore) -> (AccessResetter<FakeGrantStore>, Arc<CallsOut>) {
        let calls_out = Arc::new(CallsOut::default());
        let resetter = AccessResetter::new(
            store.clone(),
            calls_out.clone(),
            calls_out.clone(),
            host_ensured_apps(),
        );
        (resetter, calls_out)
    }

    /// Every client's sorted by id, as `store` holds them.
    fn stored_clients(store: &FakeGrantStore) -> Vec<Client> {
        let mut clients = store.tx().list_clients().unwrap();
        clients.sort_by(|a, b| a.client_id.cmp(&b.client_id));
        clients
    }

    /// The rows every reset deletes or ends, the same for both: no grant,
    /// request, code or launch is left, the family is expired at `now`, the
    /// live sessions but the caller's are revoked, and every acknowledgement
    /// is forgotten, the ended session's included.
    fn assert_every_approval_ended(
        store: &FakeGrantStore,
        sessions: &Sessions,
        now: DateTime<Utc>,
    ) {
        let mut tx = store.tx();
        assert!(tx.all_grants().unwrap().is_empty());
        assert_eq!(tx.code_request_by_id("code-request").unwrap(), None);
        assert_eq!(tx.device_request_by_id("device-request").unwrap(), None);
        assert_eq!(tx.pairing_request_by_id("pairing").unwrap(), None);
        assert_eq!(tx.session_widening_request_by_id("widening").unwrap(), None);
        assert_eq!(
            tx.authorization_code_by_request_id("code-request").unwrap(),
            None
        );
        assert_eq!(tx.launch_context_by_nonce("app-launch").unwrap(), None);
        assert_eq!(
            tx.launch_context_by_nonce("any-client-launch").unwrap(),
            None
        );
        let (_token, family) = tx
            .refresh_token_with_family_by_hash("live")
            .unwrap()
            .expect("the family row is kept");
        assert_eq!(family.expires_at, now);
        assert!(!tx
            .is_browser_session_revoked(&sessions.caller_session.sid)
            .unwrap());
        assert!(tx.is_browser_session_revoked(&sessions.other.sid).unwrap());
        assert!(tx.is_browser_session_revoked(&sessions.paired.sid).unwrap());
        for session in [&sessions.caller_session, &sessions.other, &sessions.ended] {
            assert!(!tx
                .is_session_shortfall_acknowledged_for_client(&session.sid, "app")
                .unwrap());
        }
    }

    /// The calls every reset of [`seed_access`]'s server makes: every epoch
    /// but the browser-session client's moved, the Owner prompt republished
    /// once, and every epoch moved again.
    fn expected_calls_out() -> Vec<String> {
        let mut subjects: Vec<String> = [
            WILDFLOWER_HOST_APP_CLIENT_ID,
            "fhir-ui",
            LAUNCHER_CLIENT_ID,
            "app",
        ]
        .into_iter()
        .map(str::to_owned)
        .collect();
        subjects.sort();
        [subjects.clone(), vec![REPUBLISHED.to_owned()], subjects].concat()
    }

    /// Resetting the approvals deletes every grant, request, code and launch,
    /// a request from a client no row holds and a launch bound to none
    /// included, expires every family, revokes every session but the
    /// caller's, forgets every acknowledgement, and leaves every client as it
    /// was, widened or disabled. Every epoch but the browser-session
    /// client's moves before the write and again after it, and the Owner
    /// prompt is republished once.
    #[test]
    fn resetting_the_approvals_ends_every_approval_and_keeps_every_client() {
        let store = FakeGrantStore::default();
        let now = at(5_000);
        let sessions = seed_access(&store, now);
        let clients_before = stored_clients(&store);
        let (resetter, calls_out) = resetter_over(&store);

        assert_eq!(
            resetter.reset(
                AccessReset::Approvals,
                Some(&sessions.caller_session.sid),
                now
            ),
            Ok(())
        );

        assert_every_approval_ended(&store, &sessions, now);
        assert_eq!(stored_clients(&store), clients_before);
        assert_eq!(calls_out.in_order(), expected_calls_out());
    }

    /// Resetting the approvals and apps does what resetting the approvals
    /// does, deletes every client the server doesn't keep, leaves the
    /// server-defined ones as they were, and sets the host-ensured ones back
    /// to their definition: the Launcher's loses what approvals added and its
    /// disable, keeping its name and registration time, its policy tightened
    /// as its first `wildflower/` scope tightens it, and the Authorization
    /// app's, which had no row, is inserted.
    #[test]
    fn resetting_the_approvals_and_apps_keeps_only_the_clients_the_server_keeps() {
        let store = FakeGrantStore::default();
        let now = at(5_000);
        let sessions = seed_access(&store, now);
        let clients_before = stored_clients(&store);
        let (resetter, calls_out) = resetter_over(&store);

        assert_eq!(
            resetter.reset(
                AccessReset::ApprovalsAndApps,
                Some(&sessions.caller_session.sid),
                now
            ),
            Ok(())
        );

        assert_every_approval_ended(&store, &sessions, now);
        let clients = stored_clients(&store);
        let authorization_app = clients
            .iter()
            .find(|client| client.client_id == AUTHORIZATION_APP_CLIENT_ID)
            .expect("the Authorization app's client is defined")
            .clone();
        let launcher_before = launcher_as_widened();
        let launcher_scopes: Vec<String> =
            LAUNCHER_SCOPES.iter().map(|s| (*s).to_owned()).collect();
        let host_ensured_grant_types = vec![
            crate::domain::client::AllowedGrantType::AuthorizationCode,
            crate::domain::client::AllowedGrantType::RefreshToken,
        ];
        let mut expected = vec![
            server_defined(WILDFLOWER_HOST_APP_CLIENT_ID),
            server_defined(BROWSER_SESSION_CLIENT_ID),
            server_defined("fhir-ui"),
            Client {
                redirect_uris: vec![Url::parse("https://launcher.example/team/").expect("url")],
                allowed_grant_types: host_ensured_grant_types.clone(),
                disabled_at: None,
                refresh_policy: launcher_before
                    .refresh_policy
                    .after_widening(&launcher_before.allowed_scopes, &launcher_scopes),
                allowed_scopes: launcher_scopes,
                ..launcher_before
            },
            Client {
                client_id: AUTHORIZATION_APP_CLIENT_ID.to_owned(),
                name: "Wildflower Authorization".to_owned(),
                redirect_uris: vec![Url::parse("https://authorization.example/").expect("url")],
                allowed_scopes: AUTHORIZATION_APP_SCOPES
                    .iter()
                    .map(|s| (*s).to_owned())
                    .collect(),
                allowed_grant_types: host_ensured_grant_types,
                registered_at: authorization_app.registered_at,
                refresh_policy: AUTHORIZATION_APP_REFRESH_POLICY,
                ..client(AUTHORIZATION_APP_CLIENT_ID, &[])
            },
        ];
        expected.sort_by(|a, b| a.client_id.cmp(&b.client_id));
        // A kept row keeps the registration time it had before the reset;
        // only the Authorization app's, inserted by the reset, is new.
        for row in &mut expected {
            if let Some(before) = clients_before
                .iter()
                .find(|client| client.client_id == row.client_id)
            {
                row.registered_at = before.registered_at;
            }
        }
        assert_eq!(clients, expected);
        assert_eq!(calls_out.in_order(), expected_calls_out());
    }

    /// A caller under no browser session keeps none: every live session is
    /// revoked.
    #[test]
    fn a_caller_under_no_browser_session_leaves_none_live() {
        let store = FakeGrantStore::default();
        let now = at(5_000);
        let sessions = seed_access(&store, now);
        let (resetter, _calls_out) = resetter_over(&store);

        assert_eq!(resetter.reset(AccessReset::Approvals, None, now), Ok(()));

        let mut tx = store.tx();
        for session in [&sessions.caller_session, &sessions.other, &sessions.paired] {
            assert!(tx.is_browser_session_revoked(&session.sid).unwrap());
        }
    }

    /// The revocation port, failing every move.
    struct EveryMoveFails;

    impl Revocation for EveryMoveFails {
        fn revoke_jti(
            &self,
            _jti: &str,
            _revoked_as_of: DateTime<Utc>,
            _token_expires_at: DateTime<Utc>,
            _reason: &str,
        ) -> Result<(), String> {
            unreachable!("a reset moves subjects' epochs")
        }

        fn revoke_subject_as_of_now(&self, _subject: &str) -> Result<(), String> {
            Err("the revocation store is busy".to_owned())
        }
    }

    /// A reset whose first epoch move fails writes nothing and republishes
    /// nothing: the epochs move before the write, and a retry starts the
    /// reset again from the top.
    #[test]
    fn a_failed_epoch_move_changes_nothing() {
        let store = FakeGrantStore::default();
        let now = at(5_000);
        let sessions = seed_access(&store, now);
        let clients_before = stored_clients(&store);
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        let resetter = AccessResetter::new(
            store.clone(),
            Arc::new(EveryMoveFails),
            owner_approval.clone(),
            host_ensured_apps(),
        );

        assert!(matches!(
            resetter.reset(AccessReset::ApprovalsAndApps, None, now),
            Err(AuthorizationServerError::Infrastructure { .. })
        ));

        let mut tx = store.tx();
        assert_eq!(tx.all_grants().unwrap().len(), 2);
        assert!(tx.code_request_by_id("code-request").unwrap().is_some());
        assert!(!tx.is_browser_session_revoked(&sessions.other.sid).unwrap());
        assert_eq!(stored_clients(&store), clients_before);
        assert_eq!(owner_approval.count(), 0);
    }

    /// The Authorization app's own scopes, the ones boot and migration `0062`
    /// give its client, cover every scope a reset takes: the app is where the
    /// Owner starts one.
    #[test]
    fn the_authorization_app_s_scopes_cover_a_reset() {
        use crate::domain::host_ensured_client::AUTHORIZATION_APP_SCOPES;

        let app = wildflowerhealthio_scopes::Grant::parse(AUTHORIZATION_APP_SCOPES);

        assert_eq!(app.missing_scopes(&access_resetter_scopes()), vec![]);
    }

    /// A store whose write scopes run and then fail to commit, so everything
    /// they wrote is rolled back.
    struct CommitFails {
        /// The store the scopes run over.
        store: FakeGrantStore,
    }

    impl GrantStore for CommitFails {
        type Tx<'a> = <FakeGrantStore as GrantStore>::Tx<'a>;

        fn read<T, E: From<AuthorizationServerError>>(
            &self,
            f: impl FnOnce(&mut Self::Tx<'_>) -> Result<T, E>,
        ) -> Result<T, E> {
            self.store.read(f)
        }

        fn write<T, E: From<AuthorizationServerError>>(
            &self,
            f: impl FnOnce(&mut Self::Tx<'_>) -> Result<T, E>,
        ) -> Result<T, E> {
            self.store.write(|tx| {
                f(tx)?;
                Err(AuthorizationServerError::infrastructure(
                    "commit failed",
                    "the database is busy",
                )
                .into())
            })
        }
    }

    /// A reset whose write fails to commit has moved the epochs and changed
    /// no row, and republishes nothing; a retry over a store that commits
    /// finishes it.
    #[test]
    fn a_failed_write_leaves_the_rows_and_a_retry_finishes_the_reset() {
        let store = FakeGrantStore::default();
        let now = at(5_000);
        let sessions = seed_access(&store, now);
        let clients_before = stored_clients(&store);
        let calls_out = Arc::new(CallsOut::default());
        let failing = AccessResetter::new(
            CommitFails {
                store: store.clone(),
            },
            calls_out.clone(),
            calls_out.clone(),
            host_ensured_apps(),
        );

        assert!(matches!(
            failing.reset(
                AccessReset::ApprovalsAndApps,
                Some(&sessions.caller_session.sid),
                now
            ),
            Err(AuthorizationServerError::Infrastructure { .. })
        ));

        let first_moves: Vec<String> = expected_calls_out()
            .into_iter()
            .take_while(|call| call != REPUBLISHED)
            .collect();
        assert_eq!(calls_out.in_order(), first_moves);
        assert_eq!(store.tx().all_grants().unwrap().len(), 2);
        assert!(!store
            .tx()
            .is_browser_session_revoked(&sessions.other.sid)
            .unwrap());
        assert_eq!(stored_clients(&store), clients_before);

        let (resetter, _calls_out) = resetter_over(&store);
        assert_eq!(
            resetter.reset(
                AccessReset::ApprovalsAndApps,
                Some(&sessions.caller_session.sid),
                now
            ),
            Ok(())
        );
        assert_every_approval_ended(&store, &sessions, now);
    }

    /// The revocation port, moving `allowed` epochs and failing every move
    /// after them.
    struct FailsAfter {
        /// How many moves are still allowed.
        allowed: std::sync::atomic::AtomicUsize,
    }

    impl Revocation for FailsAfter {
        fn revoke_jti(
            &self,
            _jti: &str,
            _revoked_as_of: DateTime<Utc>,
            _token_expires_at: DateTime<Utc>,
            _reason: &str,
        ) -> Result<(), String> {
            unreachable!("a reset moves subjects' epochs")
        }

        fn revoke_subject_as_of_now(&self, _subject: &str) -> Result<(), String> {
            use std::sync::atomic::Ordering;
            self.allowed
                .fetch_update(Ordering::SeqCst, Ordering::SeqCst, |left| {
                    left.checked_sub(1)
                })
                .map(|_| ())
                .map_err(|_| "the revocation store is busy".to_owned())
        }
    }

    /// A reset whose second round of epoch moves fails after the write
    /// committed answers the failure, with every row already reset; a retry
    /// finishes the moves.
    #[test]
    fn a_failed_second_epoch_move_keeps_the_committed_write_and_a_retry_finishes() {
        let store = FakeGrantStore::default();
        let now = at(5_000);
        let sessions = seed_access(&store, now);
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        let first_round = store.tx().list_clients().unwrap().len() - 1;
        let failing = AccessResetter::new(
            store.clone(),
            Arc::new(FailsAfter {
                allowed: first_round.into(),
            }),
            owner_approval.clone(),
            host_ensured_apps(),
        );

        assert!(matches!(
            failing.reset(
                AccessReset::Approvals,
                Some(&sessions.caller_session.sid),
                now
            ),
            Err(AuthorizationServerError::Infrastructure { .. })
        ));

        assert_every_approval_ended(&store, &sessions, now);
        assert_eq!(owner_approval.count(), 1);
        let (resetter, calls_out) = resetter_over(&store);
        assert_eq!(
            resetter.reset(
                AccessReset::Approvals,
                Some(&sessions.caller_session.sid),
                now
            ),
            Ok(())
        );
        assert_eq!(calls_out.in_order(), expected_calls_out());
    }

    /// Of a new server's clients, the ones its migrations and boot set up,
    /// resetting the approvals and apps keeps the ones the server keeps and
    /// removes the rest, whether the Owner may remove them from the launcher
    /// or not. A client a new migration seeds fails this test until it is
    /// listed here, as kept or removed.
    #[test]
    fn resetting_the_apps_of_a_new_server_keeps_and_removes_these_clients() {
        let pool =
            wildflowerhealthio_persistence::open_in_memory_pool().expect("open in-memory pool");
        let store =
            crate::seeding::open_and_seed_store(pool, &server_config()).expect("seed store");
        let names_of = |store: &crate::db::SqliteGrantStore| {
            let mut names: Vec<String> = store
                .read(|tx| tx.list_clients())
                .unwrap()
                .into_iter()
                .map(|client| client.name)
                .collect();
            names.sort();
            names
        };
        let before = names_of(&store);
        let calls_out = Arc::new(CallsOut::default());
        let resetter = AccessResetter::new(
            store.clone(),
            calls_out.clone(),
            calls_out,
            host_ensured_apps(),
        );

        assert_eq!(
            resetter.reset(AccessReset::ApprovalsAndApps, None, Utc::now()),
            Ok(())
        );

        let kept = names_of(&store);
        let removed: Vec<String> = before
            .into_iter()
            .filter(|name| !kept.contains(name))
            .collect();
        assert_eq!(
            kept,
            [
                "FHIR server UI",
                "Wildflower Authorization",
                "Wildflower Browsers",
                "Wildflower Host",
                "Wildflower Launcher",
            ]
        );
        assert_eq!(
            removed,
            [
                "WatchLifts",
                "Wildflower App Catalog",
                "Wildflower Server Docs"
            ]
        );
    }
}
