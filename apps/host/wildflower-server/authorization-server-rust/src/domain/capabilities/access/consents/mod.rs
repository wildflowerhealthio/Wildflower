//! Consent capabilities — the `wildflower/AuthorizationRequest.*` capabilities
//! behind `/authorization/oauth-consents/*` and `/authorization/devices/*`. The
//! capabilities are declared here and their methods live with their flow, in
//! [`oauth`] (the code-flow prompt), [`device`] (the device page's prompt,
//! a device request or a browser pairing) and [`session_widening`] (a
//! browser asking to widen its session). Each decision runs in one write
//! scope: an approval's privileged writes go through the
//! [`writers`](crate::domain::capabilities::writers) inside it, under the
//! [`DelegatedScopes`] proof it
//! obtains, so what the Owner clicked is never recorded wider than what the
//! Owner holds, and the [`OwnerPrompt`](crate::domain::owner_prompt::OwnerPrompt)
//! is republished once it has committed.
//!
//! A code-flow prompt is resolved against its client's registration once
//! ([`ResolvedCodeRequest`](crate::domain::authorization_request::code::resolved::ResolvedCodeRequest)):
//! the read and the approval carry its **presented client change**, and neither
//! goes on for a disabled client.
//!
//! Approving a request takes its **approval scopes**, the power to decide it
//! and to create what approving it creates (see
//! [`ApprovableScopes::missing_approval_scopes`]): `wildflower/Grant.c` for a
//! standing grant, `wildflower/Client.c` and `wildflower/Client.u` for a
//! registration trusted on first use, and for a code-flow request the
//! resource scopes it asks for. They depend on the request, so
//! [`ConsentDecider`] is a data-dependent capability: it holds the approver's
//! [`Grant`] and checks them per call (inside [`DelegatedScopes::clamp`]), and
//! [`ConsentReader`] reports the ones its caller lacks with the prompt.

use std::sync::Arc;

use wildflowerhealthio_scopes::{Grant, Permission, Scope, WildflowerResource};

#[cfg(doc)]
use crate::domain::authority::{ApprovableScopes, DelegatedScopes};
use crate::domain::authorization_request::code::CodeRequest;
use crate::domain::authorization_request::polled::PolledRequest;
use crate::domain::authorization_request::session_widening::SessionWideningRequest;
use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::browser_session::StaleSessionCutoff;
use crate::domain::client::presented_change::PresentedClientChange;
use crate::domain::grant::{AuthorizationCodeGrant, PatientLimit};
use crate::domain::GrantStore;
use crate::ports::OwnerApproval;

mod device;
mod oauth;
mod session_widening;

/// The scope gating [`ConsentReader`] — `wildflower/AuthorizationRequest.r`.
pub(crate) fn consent_reader_scopes() -> Vec<Scope> {
    vec![Scope::wildflower(
        WildflowerResource::AuthorizationRequest,
        Permission::READ,
    )]
}

/// The scope gating [`ConsentDecider`] — `wildflower/AuthorizationRequest.u`.
pub(crate) fn consent_decider_scopes() -> Vec<Scope> {
    vec![Scope::wildflower(
        WildflowerResource::AuthorizationRequest,
        Permission::UPDATE,
    )]
}

/// The scope approving a code-flow or device-flow request also takes, for the
/// standing grant the approval records — `wildflower/Grant.c`.
pub(crate) fn grant_creating_approval_scopes() -> Vec<Scope> {
    vec![Scope::wildflower(
        WildflowerResource::Grant,
        Permission::CREATE,
    )]
}

/// The scopes approving a code-flow request from a client trusted on first
/// use also takes, for the registration the approval creates or widens —
/// `wildflower/Client.c` and `wildflower/Client.u`, both, so what an approval
/// may write never turns on how the row stands when it lands.
pub(crate) fn client_registering_approval_scopes() -> Vec<Scope> {
    vec![
        Scope::wildflower(WildflowerResource::Client, Permission::CREATE),
        Scope::wildflower(WildflowerResource::Client, Permission::UPDATE),
    ]
}

// ---------------------------------------------------------------------------
// Read models the consent pages render — the shapes the `GET` consent
// handlers return. Pure domain data (no axum), produced by `ConsentReader`.
// ---------------------------------------------------------------------------

/// A consent prompt loaded for the launcher or the host to render — the data a
/// `GET` authorization-code consent handler needs, with the client's display
/// name and its [presented client change](PresentedClientChange) already
/// resolved.
pub struct OAuthConsentView {
    /// The request, pending as loaded.
    pub pending_request: CodeRequest,
    /// The name the card shows for the app: its registered name, or its
    /// `client_id` while it has no registration.
    pub client_name: String,
    /// How this request compares against the client's registration **as it
    /// stands now** — the warning the prompt leads with when the app, its
    /// redirect, or its scopes are new to the Owner. Recomputed on every read,
    /// never stored.
    pub presented_client_change: PresentedClientChange,
    /// The approval scopes the reader's own grant does not cover, rendered
    /// ([`ApprovableScopes::missing_approval_scopes`]): what it lacks to
    /// approve this request as asked. Empty when it may approve.
    pub missing_approval_scopes: Vec<String>,
    /// The standing grant an approval would fold into: this client's at this
    /// redirect, if the Owner has approved it there before. The card says
    /// what it already holds, and who that reaches.
    pub maybe_standing_grant: Option<AuthorizationCodeGrant>,
}

/// A device-page consent prompt (a device-code request or a browser pairing)
/// loaded for the launcher or the host. Device consent is **expandable**: the
/// approver may grant more than the device asked for, up to an envelope, so
/// the view adds that envelope to what an authorization-code prompt shows.
pub struct DeviceConsentView {
    /// The device request or browser pairing, pending as loaded.
    pub request: PolledRequest,
    /// The name the card shows for what asks: for a device request the
    /// client's registered name, or its `client_id` when it has no row; for a
    /// browser pairing the browser-session client's name.
    pub client_name: String,
    /// The scopes the card's ticks start from: what the device requested, or
    /// for a browser pairing everything the reader may delegate
    /// ([`ApprovableScopes::delegable_scopes`]) — the Owner's scopes, for the
    /// Owner.
    pub starting_scopes: Vec<String>,
    /// The expansion envelope, the most the approver may grant: for a device
    /// request the client's registered `allowed_scopes` (empty when it has no
    /// row), for a browser pairing the Owner's scopes.
    pub approvable_scopes: Vec<String>,
    /// The approval scopes the reader's own grant does not cover, rendered
    /// ([`ApprovableScopes::missing_approval_scopes`]): what it lacks to
    /// approve this request, `wildflower/Grant.c` included for a device
    /// request's standing grant. Empty when it may approve.
    pub missing_approval_scopes: Vec<String>,
}

/// A session widening's consent prompt, loaded for its card: the widening,
/// the app whose request the session fell short of, and what the approver may
/// tick.
pub struct SessionWideningConsentView {
    /// The widening, pending as loaded.
    pub request: SessionWideningRequest,
    /// The app's registered name, or its `client_id` while it has no
    /// registration.
    pub client_name: String,
    /// The scopes the card's ticks start from: what the browser asked for
    /// that the reader may pass on
    /// ([`ApprovableScopes::delegable_scopes`]). The approver may only untick.
    pub starting_scopes: Vec<String>,
    /// The approval scopes the reader's own grant does not cover
    /// ([`ApprovableScopes::missing_approval_scopes`]): what it lacks to
    /// approve the widening. Empty when it may approve.
    pub missing_approval_scopes: Vec<String>,
}

// ---------------------------------------------------------------------------
// Decision inputs / outcome.
// ---------------------------------------------------------------------------

/// The Owner's decision on a consent prompt, after the action has applied it
/// and committed.
#[derive(Debug, PartialEq, Eq)]
pub enum ConsentOutcome {
    /// Approved: a code-flow approval issued its code, a device approval
    /// recorded its grant, a pairing approval let the browser's poll start its
    /// session, a widening approval widened the browser's session.
    Approved {
        /// The client callback URL carrying the code, so the approving
        /// surface can send the browser on and finish the flow inline. Always
        /// set for a code-flow prompt; `None` on the device page.
        redirect: Option<String>,
    },
    /// Denied. Covers more than an explicit deny: an approval that grants
    /// nothing (no requested-and-allowed scope was ticked) is applied as a
    /// deny, and so is an approval of a code-flow request whose browser
    /// session has ended or whose client was disabled since it was made.
    Denied {
        /// The client callback URL carrying `error=access_denied`, with an
        /// `error_description` saying which kind of deny it was. Always set
        /// for a code-flow prompt; `None` on the device page.
        redirect: Option<String>,
    },
}

/// The Owner's approval of an authorization-code consent prompt.
pub struct ApproveOAuthConsentInput {
    /// The scopes the Owner ticked. Clamped to what the prompt may grant and
    /// to the approver's own grant; ticking none is a deny.
    pub owner_approved_scopes: Vec<String>,
    /// The SMART-on-FHIR patient this approval's code is for, required when it
    /// grants a `patient/` scope and always inside
    /// [`patient_limit`](Self::patient_limit); see
    /// [`PatientLimit::check_token_patient`]. When the request's SMART launch
    /// bound a patient, it must be that patient, or the approval fails with
    /// [`AuthorizationServerError::LaunchPatientMismatch`].
    pub patient: Option<String>,
    /// Who the app may have the `patient/` scopes for, added to the limit its
    /// standing grant holds already.
    pub patient_limit: PatientLimit,
    /// The Owner's explicit acknowledgement that they recognise this app and
    /// its redirect address. Required when approving
    /// [would change the registration](PresentedClientChange::would_change_registration)
    /// ([`WouldCreate`](PresentedClientChange::WouldCreate) or
    /// [`WouldWiden`](PresentedClientChange::WouldWiden)) — approving without it fails
    /// with [`AuthorizationServerError::RegistrationNotAcknowledged`]. Ignored for a
    /// [`NoChange`](PresentedClientChange::NoChange) request, which shows no
    /// warning to acknowledge.
    pub acknowledged_registration_change: bool,
    /// The Owner's explicit acknowledgement that the approval gives somebody
    /// `patient/` access beyond what it names: the standing scopes to a
    /// patient it adds, or a scope it adds to the patients already allowed.
    /// Required when it
    /// [would](AuthorizationCodeGrant::would_widen_patient_access) — approving
    /// without it fails with
    /// [`AuthorizationServerError::PatientAccessWideningNotAcknowledged`].
    /// Ignored otherwise.
    pub acknowledged_patient_access_widening: bool,
}

/// The Owner's approval of a device-code consent prompt.
pub struct ApproveDeviceConsentInput {
    /// The scopes the approver ticked. Clamped to the expansion envelope and
    /// to the approver's own grant; ticking none is a deny.
    pub owner_approved_scopes: Vec<String>,
    /// The SMART-on-FHIR patient the device's token is for, held to
    /// [`patient_limit`](Self::patient_limit) as the code flow's is
    /// ([`PatientLimit::check_token_patient`]). A browser pairing binds no
    /// patient and ignores both.
    pub patient: Option<String>,
    /// Who the device may have the `patient/` scopes for, added to the limit
    /// its standing grant holds already.
    pub patient_limit: PatientLimit,
    /// An optional adjusted name (the approver renaming the device or browser
    /// before approving). Left empty, a device keeps its own name, then the
    /// client's name; a browser keeps the name it paired with.
    pub device_name: Option<String>,
}

// ---------------------------------------------------------------------------
// The capabilities. Each one's methods live with their flow: the code-flow
// prompt in [`oauth`], the device page's in [`device`].
// ---------------------------------------------------------------------------

/// Read access to pending consent prompts — the `GET` sides of
/// `/authorization/oauth-consents/{id}`, `/authorization/devices/{userCode}`
/// and `/authorization/session-widenings/{id}`.
/// Statically gated by `AuthorizationRequest.r`, and it additionally holds the
/// caller's own [`Grant`], to say which approval scopes a prompt takes that
/// the caller lacks.
pub(crate) struct ConsentReader<S: GrantStore> {
    /// The store the prompts and their clients are read from.
    store: S,
    /// The reader's own grant, against which a loaded prompt reports the
    /// approval scopes the reader lacks, so a browser that can read a prompt
    /// but not approve it learns so from the prompt itself.
    reader_grant: Grant,
}

impl<S: GrantStore> ConsentReader<S> {
    /// Build the reader over a store handle and the reader's own granted
    /// scopes, lifted from the state and claims.
    pub(crate) fn new(store: S, reader_grant: Grant) -> Self {
        ConsentReader {
            store,
            reader_grant,
        }
    }
}

/// Raise pending code-flow consent prompts for the Owner — the `ask-owner`
/// side of `/authorization/oauth-consents/{id}`, what the consent card's "Ask
/// the server's owner" sends. Statically gated by `AuthorizationRequest.r`,
/// as reading the prompt is: raising one decides nothing, it only stops the
/// prompt counting as decided in the browser that made it
/// (`decidable_in_requesting_browser`), so the host notifies the Owner for
/// it, which spends from the authorization start limit the caller hands in.
/// Holds the [`OwnerApproval`] port, to republish the
/// [`OwnerPrompt`](crate::domain::owner_prompt::OwnerPrompt) with the change.
pub(crate) struct ConsentRaiser<S: GrantStore> {
    /// The store holding the code-flow request the raiser raises.
    store: S,
    /// The port that republishes the Owner prompt once a raise has committed.
    owner_approval: Arc<dyn OwnerApproval>,
}

impl<S: GrantStore> ConsentRaiser<S> {
    /// Build the raiser over a store handle and the republish port, lifted
    /// from the state.
    pub(crate) fn new(store: S, owner_approval: Arc<dyn OwnerApproval>) -> Self {
        ConsentRaiser {
            store,
            owner_approval,
        }
    }
}

/// What [`ConsentRaiser::raise_for_owner`] did with a prompt. Each is an
/// outcome the handler answers, not an error: `Raised` and `AlreadyRaised`
/// with `204 No Content`, `StartLimited` with the start limit's `429`.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum OwnerRaising {
    /// The prompt is raised for the Owner now: the Owner prompt was
    /// republished, and the host notifies.
    Raised,
    /// The prompt wasn't decidable in its requesting browser, so it was the
    /// Owner's already: nothing changed and the start limit wasn't asked.
    AlreadyRaised,
    /// The authorization start limit refused: the prompt is left as it was.
    StartLimited,
}

/// Decide (approve/deny) pending consent prompts — the `approve`/`deny` sides of
/// both consent surfaces. Statically gated by `AuthorizationRequest.u`, and it
/// additionally holds the caller's own [`Grant`] (the approve paths require the
/// request's approval scopes and reject any delegation beyond the
/// approver's authority) plus the [`OwnerApproval`] port — both lifted from
/// the state. Every decision runs in one write scope, and the
/// [`OwnerPrompt`](crate::domain::owner_prompt::OwnerPrompt) is republished
/// once it has committed, so the Owner's popup moves on; a decision that fails
/// rolls back and republishes nothing.
pub(crate) struct ConsentDecider<S: GrantStore> {
    /// The store every decision reads and writes in one write scope.
    store: S,
    /// The port that republishes the Owner prompt once a decision has
    /// committed.
    owner_approval: Arc<dyn OwnerApproval>,
    /// The server's bare origin, `https://<domain>`: the `iss` of every client
    /// callback a code-flow decision returns (RFC 9207).
    server_origin: Arc<str>,
    /// The approver's own grant: every approval must hold the request's
    /// approval scopes in it, and the Owner's ticks are clamped to it, so an
    /// approval is never recorded wider than its approver's authority.
    approver_grant: Grant,
    /// The cutoff before which a same-device session is stale: the browser
    /// session a code-flow request was made in needs to be live under it for
    /// its approval to issue a code.
    stale_session_cutoff: Arc<StaleSessionCutoff>,
}

impl<S: GrantStore> ConsentDecider<S> {
    /// Build the decider over a store handle, the republish port, the
    /// server's origin, the approver's own granted scopes and the
    /// stale-session cutoff — all lifted from the state and claims.
    pub(crate) fn new(
        store: S,
        owner_approval: Arc<dyn OwnerApproval>,
        server_origin: Arc<str>,
        approver_grant: Grant,
        stale_session_cutoff: Arc<StaleSessionCutoff>,
    ) -> Self {
        ConsentDecider {
            store,
            owner_approval,
            server_origin,
            approver_grant,
            stale_session_cutoff,
        }
    }

    /// Run `decide` in one write scope and, once it has committed a decision,
    /// republish the Owner prompt: the decided request is no longer pending.
    fn decide_and_republish<T>(
        &self,
        decide: impl FnOnce(&mut S::Tx<'_>) -> Result<T, AuthorizationServerError>,
    ) -> Result<T, AuthorizationServerError> {
        let decided = self.store.write(decide)?;
        self.owner_approval.republish_active();
        Ok(decided)
    }
}

#[cfg(test)]
mod tests {
    use crate::domain::grant_store::*;

    use chrono::{DateTime, Duration, Utc};

    use super::*;
    use crate::domain::authorization_request::code::NewCodeRequestArgs;
    use crate::domain::authorization_request::RequestStatus;
    use crate::domain::authorize_refusal::AuthorizeRefusal;
    use crate::domain::client::{Client, RegistrationSource};
    use crate::domain::client_redirect::build_client_error_redirect_url;
    use crate::domain::oauth_error_code::OAuthErrorCode;
    use crate::domain::test_fake::{
        client, code_grant, code_request, code_request_for, device_request, fixture_code_args,
        owned_scopes, pairing_request, patients, seed_fixture_browser_session, FakeGrantStore,
        RecordingOwnerApproval,
    };

    /// The server's origin, the `iss` of every client callback a decision
    /// returns.
    const SERVER_ORIGIN: &str = "https://ruth.relay.example";

    /// A decider over a clone of `store` for `approver_grant`. The fake shares
    /// its tables between clones, so a test arranges and observes rows through
    /// its own handle.
    fn decider(
        store: &FakeGrantStore,
        owner_approval: &Arc<RecordingOwnerApproval>,
        approver_grant: &Grant,
    ) -> ConsentDecider<FakeGrantStore> {
        ConsentDecider::new(
            store.clone(),
            owner_approval.clone(),
            Arc::from(SERVER_ORIGIN),
            approver_grant.clone(),
            Arc::new(StaleSessionCutoff::none()),
        )
    }

    /// Approve a code-flow consent through [`decider`].
    fn approve_code(
        store: &FakeGrantStore,
        owner_approval: &Arc<RecordingOwnerApproval>,
        id: &str,
        input: ApproveOAuthConsentInput,
        approver_grant: &Grant,
        generate_code: impl FnOnce() -> String,
    ) -> Result<ConsentOutcome, AuthorizationServerError> {
        decider(store, owner_approval, approver_grant).approve_oauth_consent(
            id,
            input,
            generate_code,
            Utc::now(),
        )
    }

    /// Approve a device-page consent through [`decider`].
    fn approve_device_consent(
        store: &FakeGrantStore,
        owner_approval: &Arc<RecordingOwnerApproval>,
        user_code: &str,
        input: ApproveDeviceConsentInput,
        approver_grant: &Grant,
        now: DateTime<Utc>,
    ) -> Result<ConsentOutcome, AuthorizationServerError> {
        decider(store, owner_approval, approver_grant).approve_device_consent(user_code, input, now)
    }

    /// Deny a device-page consent through [`decider`].
    fn deny_device_consent(
        store: &FakeGrantStore,
        owner_approval: &Arc<RecordingOwnerApproval>,
        user_code: &str,
    ) -> Result<(), AuthorizationServerError> {
        decider(store, owner_approval, &owner_grant()).deny_device_consent(user_code, Utc::now())
    }

    /// An approval of everything requested, acknowledged — the common input.
    fn approved(scopes: &[&str]) -> ApproveOAuthConsentInput {
        ApproveOAuthConsentInput {
            owner_approved_scopes: scopes.iter().map(|s| (*s).to_owned()).collect(),
            patient: None,
            patient_limit: PatientLimit::nobody(),
            acknowledged_registration_change: true,
            acknowledged_patient_access_widening: true,
        }
    }

    /// An owner-equivalent approver grant — the two universal resource wildcards.
    fn owner_grant() -> Grant {
        Grant::parse(["wildflower/*.cruds", "system/*.cruds"])
    }

    /// A paired browser's grant: every approval scope a request from a
    /// client trusted on first use takes beyond its resource scopes (it
    /// decides requests, creates grants, creates and updates clients), plus
    /// `resource_scopes`.
    fn approver_grant_with(resource_scopes: &[&str]) -> Grant {
        Grant::parse(
            [
                "wildflower/AuthorizationRequest.u",
                "wildflower/Grant.c",
                "wildflower/Client.cu",
            ]
            .iter()
            .chain(resource_scopes),
        )
    }

    /// A store with a live browser session, the fixture client registered for
    /// `read`, and its pending request `req-1`, plus a recording republish
    /// port.
    fn live_code_store() -> (FakeGrantStore, Arc<RecordingOwnerApproval>) {
        let store = FakeGrantStore::default();
        seed_fixture_browser_session(&store);
        store
            .tx()
            .upsert_client(&client("client", &["read"]))
            .unwrap();
        store
            .tx()
            .insert_code_request(&code_request(
                "req-1",
                RequestStatus::Pending,
                Utc::now() + Duration::minutes(5),
            ))
            .unwrap();
        (store, Arc::new(RecordingOwnerApproval::default()))
    }

    /// A prompt whose client was disabled since it was made isn't read, and
    /// approving it denies it instead, sending the app `access_denied` with the
    /// disabled-client sentence: no code, no grant, the Owner prompt
    /// republished.
    #[test]
    fn a_prompt_whose_client_was_disabled_is_denied_not_approved() {
        let (store, owner_approval) = live_code_store();
        assert!(store
            .tx()
            .set_client_disabled("client", Some(Utc::now()))
            .unwrap());
        let reader = ConsentReader::new(store.clone(), owner_grant());
        assert!(matches!(
            reader.oauth_consent("req-1", Utc::now()),
            Err(AuthorizationServerError::OAuthConsentNotFound { .. })
        ));
        let outcome = approve_code(
            &store,
            &owner_approval,
            "req-1",
            approved(&["read"]),
            &owner_grant(),
            || panic!("a disabled client is issued no code"),
        )
        .unwrap();
        assert_eq!(
            outcome,
            ConsentOutcome::Denied {
                redirect: Some(build_client_error_redirect_url(
                    SERVER_ORIGIN,
                    &url::Url::parse("https://example.com/cb").unwrap(),
                    OAuthErrorCode::AccessDenied,
                    AuthorizeRefusal::DisabledClient.description(),
                    "state",
                )),
            }
        );
        assert_eq!(
            store
                .tx()
                .authorization_request_by_id("req-1")
                .unwrap()
                .map(|request| request.status()),
            Some(RequestStatus::Denied)
        );
        assert!(store
            .tx()
            .grant_by_client_and_redirect(
                "client",
                &url::Url::parse("https://example.com/cb").unwrap(),
            )
            .unwrap()
            .is_none());
        assert_eq!(owner_approval.count(), 1);
    }

    /// An approval of a registered client's request issues its code, records the
    /// standing grant, returns the callback carrying the code and the client's
    /// `state`, and republishes the Owner prompt.
    #[test]
    fn approve_oauth_consent_mints_a_code_and_returns_the_redirect() {
        let (store, owner_approval) = live_code_store();
        let outcome = approve_code(
            &store,
            &owner_approval,
            "req-1",
            approved(&["read"]),
            &owner_grant(),
            || "the-code".to_owned(),
        )
        .unwrap();
        assert_eq!(
            outcome,
            ConsentOutcome::Approved {
                redirect: Some(
                    "https://example.com/cb?code=the-code&state=state\
                     &iss=https%3A%2F%2Fruth.relay.example"
                        .to_owned()
                ),
            },
        );
        assert!(store
            .tx()
            .authorization_code_by_request_id("req-1")
            .unwrap()
            .is_some());
        assert!(store
            .tx()
            .grant_by_client_and_redirect(
                "client",
                &url::Url::parse("https://example.com/cb").unwrap(),
            )
            .unwrap()
            .is_some());
        // The approval moved this request out of `pending`, so the Owner prompt
        // has to be recomputed: the prompt spans every flow, so a code-flow
        // approval may change it as much as a device one.
        assert_eq!(owner_approval.count(), 1);
    }

    /// An approval ticking no scope the request may grant is applied as a deny:
    /// the request is denied, the app hears `access_denied` with "The request
    /// was declined.", and the Owner prompt is republished.
    #[test]
    fn approve_oauth_consent_with_nothing_granted_is_a_deny() {
        let (store, owner_approval) = live_code_store();
        let outcome = approve_code(
            &store,
            &owner_approval,
            "req-1",
            approved(&["write"]),
            &owner_grant(),
            || panic!("must not mint a code on a deny"),
        )
        .unwrap();
        assert_eq!(
            outcome,
            ConsentOutcome::Denied {
                redirect: Some(
                    "https://example.com/cb?error=access_denied\
                     &error_description=The+request+was+declined.&state=state\
                     &iss=https%3A%2F%2Fruth.relay.example"
                        .to_owned()
                ),
            }
        );
        assert_eq!(
            store
                .tx()
                .authorization_request_by_id("req-1")
                .unwrap()
                .unwrap()
                .status(),
            RequestStatus::Denied,
        );
        assert_eq!(owner_approval.count(), 1);
    }

    /// A request whose SMART launch bound a patient is approved only for that
    /// patient: another patient, or none, is refused and writes nothing (no
    /// code, no grant, still pending); the launch's own patient goes through
    /// and is bound to the code.
    #[test]
    fn approve_oauth_consent_requires_the_launch_bound_patient() {
        let (store, owner_approval) = live_code_store();
        store
            .tx()
            .insert_code_request(&CodeRequest::new(
                NewCodeRequestArgs {
                    launch: Some("launch-1".to_owned()),
                    launch_bound_patient: Some("pat-1".to_owned()),
                    ..fixture_code_args("req-1", "client", owned_scopes(&["read"]))
                },
                Utc::now(),
            ))
            .unwrap();
        for patient in [Some("pat-2"), None] {
            let result = approve_code(
                &store,
                &owner_approval,
                "req-1",
                ApproveOAuthConsentInput {
                    patient: patient.map(str::to_owned),
                    ..approved(&["read"])
                },
                &owner_grant(),
                || panic!("must not mint a code for another patient"),
            );
            assert_eq!(
                result,
                Err(AuthorizationServerError::LaunchPatientMismatch {
                    id: "req-1".to_owned()
                }),
                "approving for {patient:?}",
            );
        }
        assert!(store
            .tx()
            .grant_by_client_and_redirect(
                "client",
                &url::Url::parse("https://example.com/cb").unwrap(),
            )
            .unwrap()
            .is_none());
        assert_eq!(
            store
                .tx()
                .authorization_request_by_id("req-1")
                .unwrap()
                .unwrap()
                .status(),
            RequestStatus::Pending,
        );

        approve_code(
            &store,
            &owner_approval,
            "req-1",
            ApproveOAuthConsentInput {
                patient: Some("pat-1".to_owned()),
                patient_limit: patients(&["pat-1"]),
                ..approved(&["read"])
            },
            &owner_grant(),
            || "the-code".to_owned(),
        )
        .expect("the launch's own patient is approved");
        assert_eq!(
            store
                .tx()
                .authorization_code_by_request_id("req-1")
                .unwrap()
                .expect("a code")
                .patient
                .as_deref(),
            Some("pat-1"),
        );
    }

    /// A standing grant holds one set of scopes for everyone in its limit, so
    /// approving for a patient outside it, **without** the Owner's
    /// acknowledgement, writes nothing: no code, the grant as it was, the
    /// prompt still pending. Acknowledged, the same approval lands and the
    /// limit holds both patients.
    #[test]
    fn approve_oauth_consent_rejects_an_unacknowledged_patient_access_widening() {
        let (store, owner_approval) = live_code_store();
        let standing_grant = AuthorizationCodeGrant {
            scopes: owned_scopes(&["patient/*.cruds"]),
            patient_limit: patients(&["ada"]),
            ..code_grant("g1", "client")
        };
        store
            .tx()
            .create_authorization_code_grant(&standing_grant)
            .unwrap();
        let for_grace = |acknowledged_patient_access_widening| ApproveOAuthConsentInput {
            patient: Some("grace".to_owned()),
            patient_limit: patients(&["grace"]),
            acknowledged_patient_access_widening,
            ..approved(&["read"])
        };
        let standing_grant_now = || {
            store
                .tx()
                .grant_by_client_and_redirect("client", &standing_grant.redirect_uri)
                .unwrap()
                .expect("the standing grant")
        };

        let result = approve_code(
            &store,
            &owner_approval,
            "req-1",
            for_grace(false),
            &owner_grant(),
            || panic!("must not mint a code for an unacknowledged widening"),
        );
        assert_eq!(
            result,
            Err(
                AuthorizationServerError::PatientAccessWideningNotAcknowledged {
                    id: "req-1".to_owned()
                }
            ),
        );
        assert_eq!(standing_grant_now(), standing_grant);
        assert_eq!(
            store
                .tx()
                .authorization_request_by_id("req-1")
                .unwrap()
                .unwrap()
                .status(),
            RequestStatus::Pending,
        );

        approve_code(
            &store,
            &owner_approval,
            "req-1",
            for_grace(true),
            &owner_grant(),
            || "the-code".to_owned(),
        )
        .expect("the acknowledged approval lands");
        let widened_grant = standing_grant_now();
        assert_eq!(widened_grant.patient_limit, patients(&["ada", "grace"]));
        assert_eq!(widened_grant.scopes, ["patient/*.cruds", "read"]);
    }

    /// Either flow refuses an approval whose token patient is outside the
    /// limit it approves, or that grants a `patient/` scope and names no
    /// token patient, and writes nothing: the prompt stays pending and no
    /// grant is recorded.
    #[test]
    fn an_approval_whose_patients_do_not_hold_together_writes_nothing() {
        const SCOPE: &str = "patient/Observation.rs";
        let outside_limit = (
            Some("ada"),
            patients(&["grace"]),
            AuthorizationServerError::PatientOutsideApprovedLimit {
                patient: "ada".to_owned(),
            },
        );
        let not_named = |patient_limit| {
            (
                None,
                patient_limit,
                AuthorizationServerError::PatientNotNamed {
                    patient_scopes: owned_scopes(&[SCOPE]),
                },
            )
        };
        for (patient, patient_limit, refusal) in [
            outside_limit,
            not_named(PatientLimit::nobody()),
            not_named(PatientLimit::Anyone),
        ] {
            let (store, owner_approval) = resource_scope_code_store(SCOPE);
            store
                .tx()
                .insert_device_request(&device_request(
                    "dev-1",
                    "WILD-FLWR",
                    RequestStatus::Pending,
                ))
                .unwrap();
            assert_eq!(
                approve_code(
                    &store,
                    &owner_approval,
                    "req-1",
                    ApproveOAuthConsentInput {
                        patient: patient.map(str::to_owned),
                        patient_limit: patient_limit.clone(),
                        ..approved(&[SCOPE])
                    },
                    &owner_grant(),
                    || panic!("must not mint a code"),
                ),
                Err(refusal.clone())
            );
            assert_eq!(
                approve_device_consent(
                    &store,
                    &owner_approval,
                    "WILD-FLWR",
                    ApproveDeviceConsentInput {
                        owner_approved_scopes: owned_scopes(&[SCOPE]),
                        patient: patient.map(str::to_owned),
                        patient_limit,
                        device_name: None,
                    },
                    &owner_grant(),
                    Utc::now(),
                ),
                Err(refusal)
            );
            for id in ["req-1", "dev-1"] {
                assert_eq!(
                    store
                        .tx()
                        .authorization_request_by_id(id)
                        .unwrap()
                        .map(|request| request.status()),
                    Some(RequestStatus::Pending)
                );
            }
            assert_eq!(store.tx().all_grants().unwrap(), []);
        }
    }

    /// A client this authorization server has never seen reaches consent (nothing is
    /// registered at `/authorize`), and approving it **without** the Owner's
    /// acknowledgement writes nothing at all: no client row, no grant, no code,
    /// and the prompt stays pending so they can decide again.
    #[test]
    fn approve_oauth_consent_rejects_an_unacknowledged_new_client() {
        let store = FakeGrantStore::default();
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        store
            .tx()
            .insert_code_request(&code_request(
                "req-1",
                RequestStatus::Pending,
                Utc::now() + Duration::minutes(5),
            ))
            .unwrap();
        let result = approve_code(
            &store,
            &owner_approval,
            "req-1",
            ApproveOAuthConsentInput {
                owner_approved_scopes: vec!["read".to_owned()],
                patient: None,
                patient_limit: PatientLimit::nobody(),
                acknowledged_registration_change: false,
                acknowledged_patient_access_widening: false,
            },
            &owner_grant(),
            || panic!("must not mint a code for an unacknowledged registration"),
        );
        assert_eq!(
            result,
            Err(AuthorizationServerError::RegistrationNotAcknowledged {
                id: "req-1".to_owned()
            }),
        );
        assert!(store.tx().client_by_id("client").unwrap().is_none());
        assert!(store
            .tx()
            .grant_by_client_and_redirect(
                "client",
                &url::Url::parse("https://example.com/cb").unwrap(),
            )
            .unwrap()
            .is_none());
        assert_eq!(
            store
                .tx()
                .authorization_request_by_id("req-1")
                .unwrap()
                .unwrap()
                .status(),
            RequestStatus::Pending,
        );
    }

    /// An acknowledged approval of a new client registers it: a public client
    /// named after its own `client_id`, holding the one redirect it used and
    /// exactly the granted scopes.
    #[test]
    fn approve_oauth_consent_registers_an_acknowledged_new_client() {
        let store = FakeGrantStore::default();
        seed_fixture_browser_session(&store);
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        store
            .tx()
            .insert_code_request(&code_request(
                "req-1",
                RequestStatus::Pending,
                Utc::now() + Duration::minutes(5),
            ))
            .unwrap();
        approve_code(
            &store,
            &owner_approval,
            "req-1",
            approved(&["read"]),
            &owner_grant(),
            || "the-code".to_owned(),
        )
        .unwrap();
        let registered = store
            .tx()
            .client_by_id("client")
            .unwrap()
            .expect("client row");
        assert_eq!(registered.name, "client");
        assert_eq!(registered.kind, crate::domain::client::ClientKind::Public);
        assert_eq!(
            registered.redirect_uris,
            vec![url::Url::parse("https://example.com/cb").unwrap()],
        );
        assert_eq!(registered.allowed_scopes, vec!["read".to_owned()]);
        assert_eq!(
            registered.allowed_grant_types,
            crate::domain::client::AllowedGrantType::ALL.to_vec(),
        );
        assert!(registered.secret_hash.is_none());
        assert!(registered.disabled_at.is_none());
    }

    /// Approving a known client's changed request widens its row in place: the
    /// new redirect is appended to the existing allowlist and the **granted**
    /// scopes are unioned — a requested scope the Owner pruned is not added, and
    /// the row's name and `registered_at` survive.
    #[test]
    fn approve_oauth_consent_widens_a_changed_registration() {
        let store = FakeGrantStore::default();
        seed_fixture_browser_session(&store);
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        let elsewhere = url::Url::parse("https://other.example/cb").unwrap();
        let registered_at = Utc::now() - Duration::days(30);
        let mut existing = client("client", &["read"]);
        existing.redirect_uris = vec![elsewhere.clone()];
        existing.registered_at = registered_at;
        store.tx().upsert_client(&existing).unwrap();
        let request = code_request_for(
            "req-1",
            "client",
            vec!["read".to_owned(), "write".to_owned()],
        );
        store.tx().insert_code_request(&request).unwrap();

        approve_code(
            &store,
            &owner_approval,
            "req-1",
            approved(&["read"]),
            &owner_grant(),
            || "the-code".to_owned(),
        )
        .unwrap();

        let widened = store
            .tx()
            .client_by_id("client")
            .unwrap()
            .expect("client row");
        assert_eq!(
            widened.redirect_uris,
            vec![
                elsewhere,
                url::Url::parse("https://example.com/cb").unwrap(),
            ],
        );
        // `write` was requested but pruned at consent, so it is NOT registered.
        assert_eq!(widened.allowed_scopes, vec!["read".to_owned()]);
        assert_eq!(widened.name, existing.name);
        assert_eq!(widened.registered_at, registered_at);
    }

    /// The clamp for a client trusted on first use is `allowed_scopes ∪
    /// requested_scopes`: a scope outside the registration can be granted (that
    /// is what the warning is for) and is then unioned into the row, so the next
    /// identical request is `NoChange`.
    #[test]
    fn approve_oauth_consent_may_grant_a_scope_outside_the_registration() {
        let store = FakeGrantStore::default();
        seed_fixture_browser_session(&store);
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        store
            .tx()
            .upsert_client(&client("client", &["read"]))
            .unwrap();
        let request = code_request_for("req-1", "client", vec!["write".to_owned()]);
        store.tx().insert_code_request(&request).unwrap();

        approve_code(
            &store,
            &owner_approval,
            "req-1",
            approved(&["write"]),
            &owner_grant(),
            || "the-code".to_owned(),
        )
        .unwrap();

        assert_eq!(
            store
                .tx()
                .grant_by_client_and_redirect(
                    "client",
                    &url::Url::parse("https://example.com/cb").unwrap(),
                )
                .unwrap()
                .expect("grant")
                .scopes,
            vec!["write".to_owned()],
        );
        assert_eq!(
            store
                .tx()
                .client_by_id("client")
                .unwrap()
                .unwrap()
                .allowed_scopes,
            vec!["read".to_owned(), "write".to_owned()],
        );
    }

    /// A fixed registration is exempt from trust-on-first-use in both
    /// directions: its clamp is its registered `allowed_scopes` alone, so a
    /// requested-but-unregistered scope is pruned — and with nothing left to
    /// grant the approval lands as a deny, leaving its row untouched.
    #[test]
    fn approve_oauth_consent_clamps_a_fixed_registration_to_itself() {
        let store = FakeGrantStore::default();
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        let host = Client {
            registration_source: RegistrationSource::ServerDefined,
            ..client(crate::WILDFLOWER_HOST_APP_CLIENT_ID, &["read"])
        };
        store.tx().upsert_client(&host).unwrap();
        let request = code_request_for(
            "req-1",
            crate::WILDFLOWER_HOST_APP_CLIENT_ID,
            vec!["write".to_owned()],
        );
        store.tx().insert_code_request(&request).unwrap();

        let outcome = approve_code(
            &store,
            &owner_approval,
            "req-1",
            approved(&["write"]),
            &owner_grant(),
            || panic!("nothing is grantable, so no code is minted"),
        )
        .unwrap();
        assert!(matches!(outcome, ConsentOutcome::Denied { .. }));
        assert_eq!(
            store
                .tx()
                .client_by_id(crate::WILDFLOWER_HOST_APP_CLIENT_ID)
                .unwrap()
                .unwrap(),
            host,
            "the fixed registration is never widened",
        );
    }

    /// Approving an id that names no request is `OAuthConsentNotFound`.
    #[test]
    fn approve_oauth_consent_maps_a_missing_request_to_not_found() {
        let store = FakeGrantStore::default();
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        assert_eq!(
            approve_code(
                &store,
                &owner_approval,
                "ghost",
                approved(&["read"]),
                &owner_grant(),
                || "unused".to_owned(),
            ),
            Err(AuthorizationServerError::OAuthConsentNotFound {
                id: "ghost".to_owned()
            }),
        );
    }

    /// A device approval may grant from the client's `allowed_scopes`: it
    /// records a device grant under the approver's name for the device, holding
    /// exactly the ticked scopes, and republishes the Owner prompt.
    #[test]
    fn approve_device_consent_expands_to_client_allowed_and_republishes() {
        let store = FakeGrantStore::default();
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        store
            .tx()
            .upsert_client(&client("client", &["openid", "read"]))
            .unwrap();
        store
            .tx()
            .insert_device_request(&device_request("dev-1", "UC-1", RequestStatus::Pending))
            .unwrap();
        let outcome = approve_device_consent(
            &store,
            &owner_approval,
            "UC-1",
            ApproveDeviceConsentInput {
                owner_approved_scopes: vec!["read".to_owned()],
                patient: None,
                patient_limit: PatientLimit::nobody(),
                device_name: Some("My Phone".to_owned()),
            },
            &owner_grant(),
            Utc::now(),
        )
        .unwrap();
        assert_eq!(outcome, ConsentOutcome::Approved { redirect: None });
        let grant = store
            .tx()
            .device_grant_by_client_and_device_name("client", "My Phone")
            .unwrap()
            .expect("device grant");
        assert_eq!(grant.scopes, vec!["read".to_owned()]);
        assert_eq!(owner_approval.count(), 1);
    }

    /// Denying a device prompt marks its request denied and republishes the
    /// Owner prompt; denying an unknown `user_code` is `DeviceConsentNotFound`.
    #[test]
    fn deny_device_consent_marks_denied_and_republishes() {
        let store = FakeGrantStore::default();
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        store
            .tx()
            .insert_device_request(&device_request("dev-1", "UC-1", RequestStatus::Pending))
            .unwrap();
        deny_device_consent(&store, &owner_approval, "UC-1").unwrap();
        assert_eq!(
            store
                .tx()
                .authorization_request_by_id("dev-1")
                .unwrap()
                .unwrap()
                .status(),
            RequestStatus::Denied,
        );
        assert_eq!(owner_approval.count(), 1);
        assert_eq!(
            deny_device_consent(&store, &owner_approval, "UNKNOWN"),
            Err(AuthorizationServerError::DeviceConsentNotFound {
                user_code: "UNKNOWN".to_owned()
            }),
        );
    }

    /// [`live_code_store`] with the client registered for, and its request
    /// `req-1` asking for, the one resource scope `scope`.
    fn resource_scope_code_store(scope: &str) -> (FakeGrantStore, Arc<RecordingOwnerApproval>) {
        let store = FakeGrantStore::default();
        seed_fixture_browser_session(&store);
        store
            .tx()
            .upsert_client(&client("client", &[scope]))
            .unwrap();
        let request = code_request_for("req-1", "client", vec![scope.to_owned()]);
        store.tx().insert_code_request(&request).unwrap();
        (store, Arc::new(RecordingOwnerApproval::default()))
    }

    /// A code request's resource scopes are among its approval scopes: an
    /// approver lacking one is refused whole, naming it, however it ticked.
    #[test]
    fn approve_oauth_consent_rejects_a_requested_resource_scope_the_approver_lacks() {
        let (store, owner_approval) = resource_scope_code_store("system/Patient.r");
        let approver_grant = approver_grant_with(&["system/Observation.r"]);
        let result = approve_code(
            &store,
            &owner_approval,
            "req-1",
            approved(&["system/Patient.r"]),
            &approver_grant,
            || panic!("must not mint a code when the approver lacks authority"),
        );
        assert_eq!(
            result,
            Err(AuthorizationServerError::InsufficientScope {
                missing_scopes: vec!["system/Patient.r".to_owned()],
            }),
        );
        assert_eq!(
            store
                .tx()
                .authorization_request_by_id("req-1")
                .unwrap()
                .unwrap()
                .status(),
            RequestStatus::Pending,
        );
        assert_eq!(owner_approval.count(), 0);
    }

    /// A device approval ticking a resource scope beyond the approver's own grant
    /// is `InsufficientApproverScope`, naming it, and republishes nothing.
    #[test]
    fn approve_device_consent_rejects_a_resource_scope_the_approver_cannot_delegate() {
        let store = FakeGrantStore::default();
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        store
            .tx()
            .upsert_client(&client("client", &["system/Patient.r"]))
            .unwrap();
        store
            .tx()
            .insert_device_request(&device_request("dev-1", "UC-1", RequestStatus::Pending))
            .unwrap();
        let approver_grant = approver_grant_with(&["system/Observation.r"]);
        let result = approve_device_consent(
            &store,
            &owner_approval,
            "UC-1",
            ApproveDeviceConsentInput {
                owner_approved_scopes: vec!["system/Patient.r".to_owned()],
                patient: None,
                patient_limit: PatientLimit::nobody(),
                device_name: None,
            },
            &approver_grant,
            Utc::now(),
        );
        assert_eq!(
            result,
            Err(AuthorizationServerError::InsufficientApproverScope {
                approver_missing_scopes: vec!["system/Patient.r".to_owned()],
            }),
        );
        assert_eq!(owner_approval.count(), 0);
    }

    /// A device approval ticking a resource scope the approver's grant covers is
    /// approved.
    #[test]
    fn approve_device_consent_allows_a_resource_scope_the_approver_holds() {
        let store = FakeGrantStore::default();
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        store
            .tx()
            .upsert_client(&client("client", &["system/Patient.r"]))
            .unwrap();
        store
            .tx()
            .insert_device_request(&device_request("dev-1", "UC-1", RequestStatus::Pending))
            .unwrap();
        let approver_grant = approver_grant_with(&["system/*.cruds"]);
        let outcome = approve_device_consent(
            &store,
            &owner_approval,
            "UC-1",
            ApproveDeviceConsentInput {
                owner_approved_scopes: vec!["system/Patient.r".to_owned()],
                patient: None,
                patient_limit: PatientLimit::nobody(),
                device_name: Some("My Phone".to_owned()),
            },
            &approver_grant,
            Utc::now(),
        )
        .unwrap();
        assert_eq!(outcome, ConsentOutcome::Approved { redirect: None });
    }

    /// A paired browser holding every approval scope approves a
    /// registered app within its own scopes.
    #[test]
    fn an_approver_holding_the_approval_scopes_approves_a_registered_app() {
        let (store, owner_approval) = resource_scope_code_store("system/Patient.r");
        let outcome = approve_code(
            &store,
            &owner_approval,
            "req-1",
            approved(&["system/Patient.r"]),
            &approver_grant_with(&["system/Patient.r"]),
            || "the-code".to_owned(),
        )
        .unwrap();
        assert!(matches!(outcome, ConsentOutcome::Approved { .. }));
    }

    /// Without `wildflower/Grant.c` an approval of a code request is refused
    /// whole, naming it, and writes nothing.
    #[test]
    fn approve_oauth_consent_requires_creating_the_grant() {
        let (store, owner_approval) = resource_scope_code_store("system/Patient.r");
        let result = approve_code(
            &store,
            &owner_approval,
            "req-1",
            approved(&["system/Patient.r"]),
            &Grant::parse([
                "wildflower/AuthorizationRequest.u",
                "wildflower/Client.cu",
                "system/Patient.r",
            ]),
            || panic!("must not mint a code without the power to create the grant"),
        );
        assert_eq!(
            result,
            Err(AuthorizationServerError::InsufficientScope {
                missing_scopes: vec!["wildflower/Grant.c".to_owned()],
            }),
        );
        assert!(store
            .tx()
            .grant_by_client_and_redirect(
                "client",
                &url::Url::parse("https://example.com/cb").unwrap(),
            )
            .unwrap()
            .is_none());
        assert_eq!(
            store
                .tx()
                .authorization_request_by_id("req-1")
                .unwrap()
                .unwrap()
                .status(),
            RequestStatus::Pending,
        );
        assert_eq!(owner_approval.count(), 0);
    }

    /// A code approval for a client trusted on first use writes its
    /// registration, so it takes both `wildflower/Client.c` and
    /// `wildflower/Client.u`, whether the row is missing, needs widening, or
    /// already matches: one alone is refused, naming the other, and no client
    /// row is written or changed.
    #[test]
    fn approve_oauth_consent_requires_both_client_scopes_whatever_the_row() {
        let registered = client("client", &["read"]);
        for (maybe_registered_client, requested_scopes) in [
            (None, &["read"][..]),
            (Some(&registered), &["read", "write"][..]),
            (Some(&registered), &["read"][..]),
        ] {
            for (client_scope, missing) in [
                ("wildflower/Client.c", "wildflower/Client.u"),
                ("wildflower/Client.u", "wildflower/Client.c"),
            ] {
                let store = FakeGrantStore::default();
                let owner_approval = Arc::new(RecordingOwnerApproval::default());
                if let Some(registered_client) = maybe_registered_client {
                    store.tx().upsert_client(registered_client).unwrap();
                }
                let request = code_request_for("req-1", "client", owned_scopes(requested_scopes));
                store.tx().insert_code_request(&request).unwrap();

                let result = approve_code(
                    &store,
                    &owner_approval,
                    "req-1",
                    approved(requested_scopes),
                    &Grant::parse([
                        "wildflower/AuthorizationRequest.u",
                        "wildflower/Grant.c",
                        client_scope,
                    ]),
                    || panic!("must not mint a code without the power to write the client"),
                );
                assert_eq!(
                    result,
                    Err(AuthorizationServerError::InsufficientScope {
                        missing_scopes: vec![missing.to_owned()],
                    }),
                    "{maybe_registered_client:?} {requested_scopes:?} {client_scope}",
                );
                assert_eq!(
                    store.tx().client_by_id("client").unwrap().as_ref(),
                    maybe_registered_client,
                );
            }
        }
    }

    /// With both client scopes the approval registers a new client.
    #[test]
    fn approve_oauth_consent_with_both_client_scopes_registers_a_new_client() {
        let store = FakeGrantStore::default();
        seed_fixture_browser_session(&store);
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        store
            .tx()
            .insert_code_request(&code_request(
                "req-1",
                RequestStatus::Pending,
                Utc::now() + Duration::minutes(5),
            ))
            .unwrap();
        approve_code(
            &store,
            &owner_approval,
            "req-1",
            approved(&["read"]),
            &approver_grant_with(&[]),
            || "the-code".to_owned(),
        )
        .expect("the power to register the client approves");
        assert!(store.tx().client_by_id("client").unwrap().is_some());
    }

    /// The host app's registration is fixed, so approving its changed
    /// request writes none and takes no client scope.
    #[test]
    fn approving_for_a_fixed_registration_takes_no_client_scope() {
        let store = FakeGrantStore::default();
        seed_fixture_browser_session(&store);
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        store
            .tx()
            .upsert_client(&Client {
                registration_source: RegistrationSource::ServerDefined,
                ..client(crate::WILDFLOWER_HOST_APP_CLIENT_ID, &["read"])
            })
            .unwrap();
        let request = code_request_for(
            "req-1",
            crate::WILDFLOWER_HOST_APP_CLIENT_ID,
            vec!["read".to_owned(), "write".to_owned()],
        );
        store.tx().insert_code_request(&request).unwrap();

        let outcome = approve_code(
            &store,
            &owner_approval,
            "req-1",
            approved(&["read"]),
            &Grant::parse(["wildflower/AuthorizationRequest.u", "wildflower/Grant.c"]),
            || "the-code".to_owned(),
        )
        .expect("no client scope is needed");
        assert!(matches!(outcome, ConsentOutcome::Approved { .. }));
    }

    /// Without `wildflower/Grant.c` an approval of a device request is
    /// refused, naming it, and writes nothing; a browser pairing, which
    /// records no grant, needs none.
    #[test]
    fn approve_device_consent_requires_creating_the_grant_but_a_pairing_does_not() {
        let store = FakeGrantStore::default();
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        store
            .tx()
            .upsert_client(&client("client", &["read"]))
            .unwrap();
        store
            .tx()
            .insert_device_request(&device_request("dev-1", "UC-1", RequestStatus::Pending))
            .unwrap();
        let deciding_only =
            Grant::parse(["wildflower/AuthorizationRequest.u", "wildflower/launch"]);
        let result = approve_device_consent(
            &store,
            &owner_approval,
            "UC-1",
            ApproveDeviceConsentInput {
                owner_approved_scopes: vec!["read".to_owned()],
                patient: None,
                patient_limit: PatientLimit::nobody(),
                device_name: Some("My Phone".to_owned()),
            },
            &deciding_only,
            Utc::now(),
        );
        assert_eq!(
            result,
            Err(AuthorizationServerError::InsufficientScope {
                missing_scopes: vec!["wildflower/Grant.c".to_owned()],
            }),
        );
        assert!(store
            .tx()
            .device_grant_by_client_and_device_name("client", "My Phone")
            .unwrap()
            .is_none());
        assert_eq!(owner_approval.count(), 0);

        store
            .tx()
            .insert_pairing_request(&pairing_request("pair-1", "UC-2", "Laptop"))
            .unwrap();
        let outcome = approve_device_consent(
            &store,
            &owner_approval,
            "UC-2",
            ApproveDeviceConsentInput {
                owner_approved_scopes: vec!["wildflower/launch".to_owned()],
                patient: None,
                patient_limit: PatientLimit::nobody(),
                device_name: None,
            },
            &deciding_only,
            Utc::now(),
        )
        .expect("a pairing takes no grant-creating scope");
        assert_eq!(outcome, ConsentOutcome::Approved { redirect: None });
    }

    /// The prompt a reader loads says which approval scopes it lacks for
    /// this request, and nothing for a reader holding them all.
    #[test]
    fn consent_reader_says_which_approval_scopes_the_reader_lacks() {
        let read_by = |reader_grant: Grant| {
            let store = FakeGrantStore::default();
            store
                .tx()
                .insert_code_request(&code_request(
                    "req-1",
                    RequestStatus::Pending,
                    Utc::now() + Duration::minutes(5),
                ))
                .unwrap();
            ConsentReader::new(store, reader_grant)
                .oauth_consent("req-1", Utc::now())
                .expect("view")
                .missing_approval_scopes
        };
        assert_eq!(
            read_by(Grant::parse(["wildflower/AuthorizationRequest.r"])),
            [
                "wildflower/AuthorizationRequest.u",
                "wildflower/Grant.c",
                "wildflower/Client.c",
                "wildflower/Client.u",
            ],
        );
        assert_eq!(read_by(owner_grant()), Vec::<String>::new());
    }

    /// A device prompt's read says the same: a device request takes
    /// `wildflower/Grant.c`, a browser pairing only deciding it.
    #[test]
    fn consent_reader_says_which_approval_scopes_a_device_prompt_takes() {
        let store = FakeGrantStore::default();
        store
            .tx()
            .insert_device_request(&device_request("dev-1", "UC-1", RequestStatus::Pending))
            .unwrap();
        store
            .tx()
            .insert_pairing_request(&pairing_request("pair-1", "UC-2", "Laptop"))
            .unwrap();
        let reader =
            ConsentReader::new(store, Grant::parse(["wildflower/AuthorizationRequest.ru"]));
        assert_eq!(
            reader
                .device_consent("UC-1", Utc::now())
                .expect("view")
                .missing_approval_scopes,
            ["wildflower/Grant.c"],
        );
        assert_eq!(
            reader
                .device_consent("UC-2", Utc::now())
                .expect("view")
                .missing_approval_scopes,
            Vec::<String>::new(),
        );
    }

    /// Only a pending, unexpired code-flow request loads as a prompt; an expired
    /// one, one still waiting on its browser's limited page, and an unknown id
    /// are each `OAuthConsentNotFound`.
    #[test]
    fn load_pending_code_request_accepts_a_live_request_and_refuses_the_rest() {
        let store = FakeGrantStore::default();
        store
            .tx()
            .insert_code_request(&code_request(
                "req-1",
                RequestStatus::Pending,
                Utc::now() + Duration::minutes(5),
            ))
            .unwrap();
        let loaded = oauth::load_pending_code_request(&mut store.tx(), "req-1", Utc::now())
            .expect("live request");
        assert_eq!(loaded.id, "req-1");
        assert_eq!(loaded.sid, crate::domain::test_fake::FIXTURE_SID);

        // Expired / waiting on its limited page / unknown → OAuthConsentNotFound.
        store
            .tx()
            .insert_code_request(&code_request(
                "expired",
                RequestStatus::Pending,
                Utc::now() - Duration::minutes(1),
            ))
            .unwrap();
        store
            .tx()
            .insert_code_request(&code_request(
                "on-limited-page",
                RequestStatus::AwaitingLimitedPage,
                Utc::now() + Duration::minutes(5),
            ))
            .unwrap();
        for id in ["expired", "on-limited-page", "ghost"] {
            assert_eq!(
                oauth::load_pending_code_request(&mut store.tx(), id, Utc::now()),
                Err(AuthorizationServerError::OAuthConsentNotFound { id: id.to_owned() }),
            );
        }
    }

    /// The reader loads a pending code-flow prompt of a registered client with the
    /// request as stored.
    #[test]
    fn consent_reader_oauth_consent_resolves_the_client_name() {
        let store = FakeGrantStore::default();
        store
            .tx()
            .upsert_client(&client("client", &["read"]))
            .unwrap();
        store
            .tx()
            .insert_code_request(&code_request(
                "req-1",
                RequestStatus::Pending,
                Utc::now() + Duration::minutes(5),
            ))
            .unwrap();
        let reader = ConsentReader::new(store, owner_grant());
        let view = reader.oauth_consent("req-1", Utc::now()).expect("view");
        assert_eq!(view.pending_request.id, "req-1");
        assert_eq!(
            view.pending_request.redirect_uri.as_str(),
            "https://example.com/cb"
        );
    }

    /// A client row the store cannot read fails the prompt read instead of
    /// rendering as an unknown (`WouldCreate`) client, on both consent surfaces.
    #[test]
    fn consent_reader_surfaces_a_client_read_failure() {
        use crate::db::SqliteGrantStore;
        use diesel::RunQueryDsl;

        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        store
            .write(|tx| tx.upsert_client(&client("client", &["read"])))
            .unwrap();
        store
            .write(|tx| {
                tx.insert_code_request(&code_request(
                    "req-1",
                    RequestStatus::Pending,
                    Utc::now() + Duration::minutes(5),
                ))
            })
            .unwrap();
        store
            .write(|tx| {
                tx.insert_device_request(&device_request(
                    "dev-1",
                    "USER-CODE",
                    RequestStatus::Pending,
                ))
            })
            .unwrap();
        let mut conn = store.pool().get().expect("check out a connection");
        diesel::sql_query(
            "UPDATE clients SET allowed_scopes = 'not json' WHERE client_id = 'client'",
        )
        .execute(&mut conn)
        .expect("corrupt the stored row");
        drop(conn);

        let reader = ConsentReader::new(store, owner_grant());
        assert!(matches!(
            reader.oauth_consent("req-1", Utc::now()),
            Err(AuthorizationServerError::Infrastructure { .. })
        ));
        assert!(matches!(
            reader.device_consent("USER-CODE", Utc::now()),
            Err(AuthorizationServerError::Infrastructure { .. })
        ));
    }

    /// Raising a prompt for the Owner asks the start limit, and once admitted
    /// clears what made it decidable in the requesting browser and
    /// republishes; it decides nothing. Raising it again spends nothing, and
    /// a prompt no longer pending is not found.
    #[test]
    fn raising_a_prompt_for_the_owner_leaves_it_pending_and_republishes() {
        let store = FakeGrantStore::default();
        let request = CodeRequest::new(
            NewCodeRequestArgs {
                decidable_in_requesting_browser: true,
                ..fixture_code_args("req-1", "client", owned_scopes(&["read"]))
            },
            Utc::now(),
        );
        store.tx().insert_code_request(&request).unwrap();
        store
            .tx()
            .insert_code_request(&code_request(
                "req-2",
                RequestStatus::Denied,
                Utc::now() + Duration::minutes(5),
            ))
            .unwrap();
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        let raiser = ConsentRaiser::new(store, owner_approval.clone());

        assert_eq!(
            raiser.raise_for_owner("req-1", || false, Utc::now()),
            Ok(OwnerRaising::StartLimited),
        );
        assert!(
            raiser
                .store
                .tx()
                .code_request_by_id("req-1")
                .unwrap()
                .unwrap()
                .decidable_in_requesting_browser,
            "a refused raise leaves the prompt as it was"
        );
        assert_eq!(owner_approval.count(), 0);

        assert_eq!(
            raiser.raise_for_owner("req-1", || true, Utc::now()),
            Ok(OwnerRaising::Raised),
        );
        let raised = raiser
            .store
            .tx()
            .code_request_by_id("req-1")
            .unwrap()
            .unwrap();
        assert!(!raised.decidable_in_requesting_browser);
        assert_eq!(raised.state.status(), RequestStatus::Pending);
        assert_eq!(owner_approval.count(), 1);
        assert_eq!(
            raiser.raise_for_owner(
                "req-1",
                || panic!("an already-raised prompt spends nothing"),
                Utc::now()
            ),
            Ok(OwnerRaising::AlreadyRaised),
        );

        assert_eq!(
            raiser.raise_for_owner("req-2", || true, Utc::now()),
            Err(AuthorizationServerError::OAuthConsentNotFound {
                id: "req-2".to_owned()
            }),
        );
    }
}
