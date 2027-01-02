//! [`AuthorizationServerError`] — the authorization server domain's failure vocabulary, shaped like
//! apps' `AppsError`: a small set of **semantic**, client-facing
//! outcomes plus one opaque infrastructure variant. The HTTP layer
//! (`crate::http::errors`) renders each to a status and wire body; nothing
//! here knows about HTTP, and the store ([`crate::db`]) produces
//! [`Infrastructure`](AuthorizationServerError::Infrastructure) without leaking its
//! database error types up to the routes. The semantic `*NotFound` outcomes are
//! decided one layer up, in `domain::capabilities`, so both the `SQLite`
//! adapter and the in-memory test fake speak only the primitive port contract.

use wildflowerhealthio_scope_capabilities::MissingScopes;

/// The ways an authorization server domain operation can fail. The `*NotFound` variants
/// are semantic, client-facing outcomes that are part of the wire contract
/// (each renders as a structured JSON 404 keyed by the resource's identifying
/// field); [`Infrastructure`](AuthorizationServerError::Infrastructure) is an opaque
/// infrastructure failure rendered as a logged, empty 500. Its audience is the
/// Owner's UI on the `/authorization` surface, which acts on the semantic
/// variants, and every operation when the store fails. Each semantic 4xx
/// renders as JSON naming the variant in `error`, with the identifying field
/// beside it, so the Owner's UI can tell which thing went missing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthorizationServerError {
    /// No pending, unexpired authorization-code consent has this id — the
    /// Owner-facing `/authorization/oauth-consents/{id}` surface's 404.
    OAuthConsentNotFound {
        /// The authorization request id the Owner's UI asked for.
        id: String,
    },
    /// No pending, unexpired device-code consent has this user code — the
    /// Owner-facing `/authorization/devices/{userCode}` surface's 404.
    DeviceConsentNotFound {
        /// The user code the Owner's UI asked for.
        user_code: String,
    },
    /// No standing grant has this id — the `/authorization/grants/{id}` 404.
    GrantNotFound {
        /// The grant id the Owner's UI asked for.
        id: String,
    },
    /// No standing browser session has this `sid` — the
    /// `DELETE /authorization/browser-sessions/{sid}` 404.
    BrowserSessionNotFound {
        /// The session id the Owner's UI asked to revoke.
        sid: String,
    },
    /// No registered client has this `client_id` — the
    /// `PATCH /authorization/clients/{clientId}` 404, and the registration
    /// endpoint's for `GET` and `DELETE /authorization/register/{clientId}`.
    ClientNotFound {
        /// The client the Owner's UI asked to change.
        client_id: String,
    },
    /// The Owner tried to disable an essential client — the
    /// `PATCH /authorization/clients/{clientId}` **409**. Disabling it would
    /// leave the Owner no way in (see
    /// `is_essential_client`).
    /// Nothing is written when it is raised.
    EssentialClient {
        /// The essential client the Owner tried to disable.
        client_id: String,
    },
    /// The client is one the server defines (the host app's, the
    /// browser-session client, the FHIR server UI's) — the registration
    /// endpoint's **403**: it can't register over one or delete one. Nothing
    /// is written when it is raised.
    ServerDefinedClient {
        /// The server-defined client the caller named.
        client_id: String,
    },
    /// The client is one the host ensures at every boot (the Launcher's, the
    /// Authorization app's) — the registration endpoint's **403**: it can't
    /// register over one or delete one, so the Owner's way in stays. Nothing
    /// is written when it is raised.
    HostEnsuredClient {
        /// The host-ensured client the caller named.
        client_id: String,
    },
    /// The caller asked the registration endpoint to delete its own client —
    /// a **403**: an app can't delete itself into a "new app" warning.
    /// Nothing is written when it is raised.
    OwnClient {
        /// The caller's own client.
        client_id: String,
    },
    /// The registration endpoint refused a redirect URI the caller presented —
    /// RFC 7591 §3.2.2's `invalid_redirect_uri`, a **400**. Nothing is written
    /// when it is raised.
    InvalidRedirectUri {
        /// What was wrong, for the app's developer.
        description: &'static str,
    },
    /// The registration endpoint refused the client metadata the caller
    /// presented — RFC 7591 §3.2.2's `invalid_client_metadata`, a **400**:
    /// a field this server can't register, or a `client_id` registered with
    /// other metadata. Nothing is written when it is raised.
    InvalidClientMetadata {
        /// What was wrong, for the app's developer.
        description: &'static str,
    },
    /// No authorization request has this id — the `/oauth/authorize/{id}`
    /// polling endpoint's 404, which the wait page's poll hears.
    AuthorizationRequestNotFound {
        /// The authorization request id the wait page polled.
        id: String,
    },
    /// No session widening the caller may see has this id — the Owner's
    /// `/authorization/session-widenings/{id}` 404 (none pending and
    /// unexpired), and the limited page's
    /// `POST /oauth/session-widenings/{id}/poll` 404 (none asked in this
    /// browser's session).
    SessionWideningNotFound {
        /// The session widening id the caller asked for.
        id: String,
    },
    /// The caller authenticated, but their token doesn't cover the scope(s) the
    /// `/authorization` operation requires — the surface's **403**. `missing_scopes`
    /// are the rendered scopes the caller must additionally hold. Raised when the
    /// [`Scoped`](wildflowerhealthio_scope_capabilities::Scoped) extractor rejects (via
    /// `From<MissingScopes>`), and when a consent approval's approver lacks one
    /// of the request's approval scopes (`wildflower/Grant.c` for a standing
    /// grant, `wildflower/Client.c` and `wildflower/Client.u` for a
    /// registration trusted on first use, a code request's resource scopes),
    /// which depend on the request and so are checked per call. Nothing is
    /// written when an approval raises it.
    InsufficientScope {
        /// The rendered scopes the caller lacks.
        missing_scopes: Vec<String>,
    },
    /// An approver tried to grant a client more than they themselves hold —
    /// the consent approve surfaces' **403**. `approver_missing_scopes` are the rendered
    /// scopes the approval would grant that the approver's own token does not
    /// cover ("you can't delegate more permission than you have"). Semantic and
    /// client-facing: the approver must step up (or narrow their approval).
    /// It renders as the same 403 body as
    /// [`InsufficientScope`](AuthorizationServerError::InsufficientScope).
    InsufficientApproverScope {
        /// The rendered scopes the approval would grant beyond the approver's
        /// own token.
        approver_missing_scopes: Vec<String>,
    },
    /// The Owner approved an authorization-code consent whose client is new to
    /// this authorization server (or whose redirect / scopes step outside its
    /// registration) without acknowledging that warning — the consent approve
    /// surface's **409**. Semantic and client-facing: the launcher must show the
    /// registration warning and send
    /// `acknowledgedRegistrationChange: true`. Nothing is written when it is raised.
    RegistrationNotAcknowledged {
        /// The authorization request the Owner approved.
        id: String,
    },
    /// The Owner approved an authorization-code consent whose SMART launch
    /// bound a patient, naming a different patient (or none) — the consent
    /// approve surface's **409**. Nothing is written when it is raised.
    LaunchPatientMismatch {
        /// The authorization request the Owner approved.
        id: String,
    },
    /// The Owner approved an authorization-code consent that would give
    /// somebody `patient/` access beyond what the approval names (see
    /// [`would_widen_patient_access`](crate::domain::grant::AuthorizationCodeGrant::would_widen_patient_access)),
    /// without acknowledging it — the consent approve surface's **409**. The
    /// card must show who would receive what and send
    /// `acknowledgedPatientAccessWidening: true`. Nothing is written when it
    /// is raised.
    PatientAccessWideningNotAcknowledged {
        /// The authorization request the Owner approved.
        id: String,
    },
    /// The Owner approved a consent, in either flow, whose token is for a
    /// patient outside the limit the same approval names — the approve
    /// surfaces' **409**. Nothing is written when it is raised.
    PatientOutsideApprovedLimit {
        /// The patient the approval names its token for.
        patient: String,
    },
    /// The Owner approved a `patient/` scope, in either flow, without naming
    /// the patient the token is for, so it would reach nobody — the approve
    /// surfaces' **409**. Nothing is written when it is raised.
    PatientNotNamed {
        /// The `patient/` scopes the approval would grant.
        patient_scopes: Vec<String>,
    },
    /// An infrastructure failure in the backing store (a lock, query, or
    /// mapping error) — opaque to clients: the HTTP layer logs `context` +
    /// `source` and answers an empty 500. The cause is captured as text so
    /// this type stays free of the store's database error types.
    Infrastructure {
        /// A fixed phrase saying what the store was doing when it failed.
        context: &'static str,
        /// The cause's `Display` text. Kept as text, not an error source, so
        /// no database error type reaches the routes.
        source: String,
    },
}

// `Display`/`Error` are hand-written (not `thiserror`-derived) because the
// `Infrastructure` variant deliberately names its field `source` for symmetry
// with apps' `AppsError`, and `thiserror` would treat that `String` as
// the structured error source (which it cannot be).
impl std::fmt::Display for AuthorizationServerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AuthorizationServerError::OAuthConsentNotFound { id } => {
                write!(f, "no pending oauth consent with id {id}")
            }
            AuthorizationServerError::DeviceConsentNotFound { user_code } => {
                write!(f, "no pending device consent with user code {user_code}")
            }
            AuthorizationServerError::GrantNotFound { id } => write!(f, "no grant with id {id}"),
            AuthorizationServerError::BrowserSessionNotFound { sid } => {
                write!(f, "no standing browser session with sid {sid}")
            }
            AuthorizationServerError::ClientNotFound { client_id } => {
                write!(f, "no client with id {client_id}")
            }
            AuthorizationServerError::EssentialClient { client_id } => {
                write!(f, "the essential client {client_id} cannot be disabled")
            }
            AuthorizationServerError::ServerDefinedClient { client_id } => {
                write!(
                    f,
                    "the server-defined client {client_id} cannot be registered over or deleted"
                )
            }
            AuthorizationServerError::HostEnsuredClient { client_id } => {
                write!(
                    f,
                    "the host-ensured client {client_id} cannot be registered over or deleted"
                )
            }
            AuthorizationServerError::OwnClient { client_id } => {
                write!(
                    f,
                    "the caller's own client {client_id} cannot be deleted by it"
                )
            }
            AuthorizationServerError::InvalidRedirectUri { description }
            | AuthorizationServerError::InvalidClientMetadata { description } => {
                write!(f, "{description}")
            }
            AuthorizationServerError::AuthorizationRequestNotFound { id } => {
                write!(f, "no authorization request with id {id}")
            }
            AuthorizationServerError::SessionWideningNotFound { id } => {
                write!(f, "no session widening with id {id}")
            }
            AuthorizationServerError::InsufficientScope { missing_scopes } => {
                write!(
                    f,
                    "insufficient scope; missing {}",
                    missing_scopes.join(" ")
                )
            }
            AuthorizationServerError::InsufficientApproverScope {
                approver_missing_scopes,
            } => {
                write!(
                    f,
                    "approver cannot delegate scopes they do not hold: {}",
                    approver_missing_scopes.join(" ")
                )
            }
            AuthorizationServerError::RegistrationNotAcknowledged { id } => {
                write!(
                    f,
                    "consent {id} names an unregistered client, redirect, or scope and was \
                     approved without acknowledging it"
                )
            }
            AuthorizationServerError::LaunchPatientMismatch { id } => {
                write!(
                    f,
                    "consent {id} was approved for a patient other than the one its launch binds"
                )
            }
            AuthorizationServerError::PatientAccessWideningNotAcknowledged { id } => {
                write!(
                    f,
                    "consent {id} would give patients beyond those it was approved for more \
                     access, without acknowledging it"
                )
            }
            AuthorizationServerError::PatientOutsideApprovedLimit { .. } => {
                f.write_str("the approval's token is for a patient outside the limit it approves")
            }
            AuthorizationServerError::PatientNotNamed { patient_scopes } => {
                write!(
                    f,
                    "the approval grants {} and names no patient for its token",
                    patient_scopes.join(" ")
                )
            }
            AuthorizationServerError::Infrastructure { context, source } => {
                write!(f, "{context}: {source}")
            }
        }
    }
}

impl std::error::Error for AuthorizationServerError {}

impl AuthorizationServerError {
    /// Wrap an infrastructure failure (a store lock, query, or row-mapping
    /// error) as an opaque
    /// [`Infrastructure`](AuthorizationServerError::Infrastructure), capturing `context`
    /// and the cause's `Display` text. The store calls this so its database
    /// error types never reach the HTTP layer.
    #[must_use]
    pub fn infrastructure(context: &'static str, source: impl std::fmt::Display) -> Self {
        AuthorizationServerError::Infrastructure {
            context,
            source: source.to_string(),
        }
    }
}

/// A `Scoped` rejection is an insufficient-scope error.
impl From<MissingScopes> for AuthorizationServerError {
    /// The [`Scoped`](wildflowerhealthio_scope_capabilities::Scoped) extractor's
    /// rejection — the caller's token doesn't cover the capability's required
    /// scopes — becomes
    /// [`InsufficientScope`](AuthorizationServerError::InsufficientScope), naming
    /// the `missing` scopes, so it reaches the wire through this error's
    /// rendering like any other failure.
    fn from(missing: MissingScopes) -> Self {
        AuthorizationServerError::InsufficientScope {
            missing_scopes: missing.into_rendered(),
        }
    }
}
