//! `GET /authorization/oauth-consents/{id}`: the consent card an app's request
//! is decided on, and the body it is drawn from.

use chrono::Utc;

use axum::extract::Path;
use axum::Json;
use serde::Serialize;
use utoipa::ToSchema;
use wildflowerhealthio_scopes::Scope;

use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::capabilities::{OAuthConsentView, Scoped};
use crate::domain::client::presented_change::PresentedClientChange;
use crate::domain::grant::{AuthorizationCodeGrant, PatientLimit};
use crate::http::errors::OAuthConsentNotFoundBody;
use crate::live_bindings::LiveConsentReader;

/// Body returned to the launcher when it loads an authorization-code consent
/// prompt — describes the client, scopes, and any pre-approved subset. Local to
/// this one route (its only reader); the shapes two consent surfaces share live
/// in [`crate::http::wire_representations`].
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OAuthConsent {
    /// The request's id, which the card approves or denies by.
    pub(crate) id: String,
    /// The app's public `client_id`.
    pub(crate) client_id: String,
    /// The client's registered display name, so the consent UI can name the
    /// app instead of showing a raw `client_id`. Falls back to the
    /// `client_id` when the registration lookup misses.
    pub(crate) client_name: String,
    /// Everything the app asked for, in request order.
    pub(crate) scopes: Vec<String>,
    /// Where the app will be sent back to with the code.
    #[schema(value_type = String)]
    pub(crate) redirect_uri: url::Url,
    /// The requested scopes a standing grant already covers, ticked to start
    /// with.
    pub(crate) pre_approved_scopes: Vec<String>,
    /// The patient on the request's approval. A request the card can load is
    /// pending, so it carries no approval and this is `null`. The patient a
    /// launch names is `launchBoundPatient`.
    pub(crate) patient: Option<String>,
    /// The patient the request's SMART launch names. An approval must name
    /// this patient, or it is refused with `409 LaunchPatientMismatch`.
    /// `null` when no launch names one, as for a plain OAuth request.
    #[schema(required = true)]
    pub(crate) launch_bound_patient: Option<String>,
    /// How this request compares against the client's registration **right
    /// now** — the warning the consent UI leads with, and the flag that makes
    /// its acknowledgement checkbox mandatory.
    pub(crate) registration: ClientRegistrationBody,
    /// The approval scopes the caller's own token lacks to approve this
    /// request (`wildflower/Grant.c`, and `wildflower/Client.c` or
    /// `wildflower/Client.u` when approving would register or widen the
    /// client). Empty when it may approve; otherwise the consent UI asks the
    /// server's Owner in place of Allow.
    pub(crate) missing_approval_scopes: Vec<String>,
    /// The health-record scopes the app's standing grant already holds, and
    /// who its `patient/` ones reach; `null` when it has no standing grant.
    /// Everyone those reach has the same scopes, so an approval that adds a
    /// patient brings them its `patient/` ones, and one that adds such a
    /// scope brings it to everyone already reached; the card says so and the
    /// approval acknowledges it.
    #[schema(required = true)]
    pub(crate) standing_patient_access: Option<StandingPatientAccessBody>,
}

/// Wire shape of [`OAuthConsent::standing_patient_access`].
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StandingPatientAccessBody {
    /// Who the `patient/` scopes reach today: anyone, or the patients the
    /// Owner has approved.
    pub(crate) patient_limit: PatientLimit,
    /// The standing grant's FHIR scopes, in the grant's order; empty when it
    /// holds none. A `system/` one is here because it covers the `patient/`
    /// scopes an approval would otherwise add.
    pub(crate) scopes: Vec<String>,
}

/// A standing grant's patient access, for the card.
impl From<AuthorizationCodeGrant> for StandingPatientAccessBody {
    /// Keep the FHIR scopes of `standing_grant`, and its limit.
    fn from(standing_grant: AuthorizationCodeGrant) -> Self {
        StandingPatientAccessBody {
            scopes: standing_grant
                .scopes
                .into_iter()
                .filter(|scope| matches!(Scope::from(scope.as_str()), Scope::FhirResource(_)))
                .collect(),
            patient_limit: standing_grant.patient_limit,
        }
    }
}

/// Wire shape of [`OAuthConsent::registration`] — the
/// [`PresentedClientChange`], `status`-tagged.
///
/// `{"status":"registered"}` for a request that matches the registration,
/// `{"status":"new"}` for a client this authorization server has never seen, and
/// `{"status":"changed","redirectUriIsNew":…,"newScopes":[…]}` when a known
/// client steps outside its registration.
#[derive(Debug, Serialize, ToSchema)]
#[serde(tag = "status", rename_all = "lowercase")]
pub(crate) enum ClientRegistrationBody {
    /// The redirect is registered and every scope is covered: nothing new
    /// for the Owner to acknowledge.
    Registered,
    /// The Owner has never approved this app; nothing about it is stored
    /// until they do.
    New,
    /// The app is known, but the request steps outside its registration: a
    /// new redirect, new scopes, or both.
    Changed {
        /// The presented `redirect_uri` is on no allowlist entry.
        #[serde(rename = "redirectUriIsNew")]
        redirect_uri_is_new: bool,
        /// The requested scopes the registration does not cover, in request
        /// order.
        #[serde(rename = "newScopes")]
        new_scopes: Vec<String>,
    },
}

/// The domain change on the wire.
impl From<PresentedClientChange> for ClientRegistrationBody {
    /// Render the domain change onto the wire.
    fn from(registration: PresentedClientChange) -> Self {
        match registration {
            PresentedClientChange::NoChange => ClientRegistrationBody::Registered,
            PresentedClientChange::WouldCreate => ClientRegistrationBody::New,
            PresentedClientChange::WouldWiden {
                redirect_uri_is_new,
                unregistered_requested_scopes: new_scopes,
            } => ClientRegistrationBody::Changed {
                redirect_uri_is_new,
                new_scopes,
            },
        }
    }
}

/// `GET /authorization/oauth-consents/{id}` — load a pending authorization-code consent
/// prompt for the launcher to render (scope `wildflower/AuthorizationRequest.r`).
#[utoipa::path(
    get,
    tag = "Owner consent",
    path = "/oauth-consents/{id}",
    params(("id" = String, Path, description = "The authorization request's id")),
    responses(
        (status = 200, description = "The pending request, for its consent card", body = OAuthConsent),
        (status = 404, description = "No pending code-flow request the card may load has that id: unknown, decided, expired, still waiting on its browser's limited page, or for a client disabled since", body = OAuthConsentNotFoundBody),
        (status = 500, description = "A store failed; logged, with no body"),
    ),
)]
pub(super) async fn handle_get_oauth_consent(
    consents: Scoped<LiveConsentReader>,
    Path(id): Path<String>,
) -> Result<Json<OAuthConsent>, AuthorizationServerError> {
    let OAuthConsentView {
        pending_request,
        client_name,
        presented_client_change,
        missing_approval_scopes,
        maybe_standing_grant,
    } = consents.oauth_consent(&id, Utc::now())?;
    Ok(Json(OAuthConsent {
        id: id.clone(),
        patient: pending_request
            .state
            .approval()
            .and_then(|approval| approval.patient.clone()),
        launch_bound_patient: pending_request.launch_bound_patient,
        client_id: pending_request.client_id,
        client_name,
        scopes: pending_request.requested_scopes,
        redirect_uri: pending_request.redirect_uri,
        pre_approved_scopes: pending_request.pre_approved_scopes,
        registration: presented_client_change.into(),
        missing_approval_scopes,
        standing_patient_access: maybe_standing_grant.map(StandingPatientAccessBody::from),
    }))
}
