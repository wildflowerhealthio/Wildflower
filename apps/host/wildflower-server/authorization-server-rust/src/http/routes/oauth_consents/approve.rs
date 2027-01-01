//! `POST /authorization/oauth-consents/{id}/approve`: the Owner approves an app's
//! request from its consent card.

use axum::extract::Path;
use axum::Json;
use chrono::Utc;
use serde::Deserialize;
use utoipa::ToSchema;
use wildflowerhealthio_scope_capabilities::InsufficientScopeBody;

use crate::crypto_util::random_token::generate_authorization_code;
use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::capabilities::{ApproveOAuthConsentInput, Scoped};
use crate::domain::grant::PatientLimit;
use crate::http::errors::{
    LaunchPatientMismatchBody, OAuthConsentNotFoundBody, PatientAccessWideningNotAcknowledgedBody,
    PatientNotNamedBody, PatientOutsideApprovedLimitBody, RegistrationNotAcknowledgedBody,
};
use crate::http::wire_representations::ConsentResult;
use crate::live_bindings::LiveConsentDecider;

/// Body posted by the launcher to approve an authorization-code consent prompt.
///
/// Its own shape rather than the device flow's
/// [`ApproveBody`](crate::http::wire_representations::ApproveBody): only this
/// surface carries a registration warning, so only this body demands the
/// acknowledgement, and the device flow keeps no field it would always have to
/// send.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ApproveOAuthConsentBody {
    /// The scopes the Owner ticked.
    pub(crate) approved_scopes: Vec<String>,
    /// The FHIR `Patient` id this approval's token is for, which
    /// `patient_limit` must admit; required when a `patient/` scope is
    /// granted. When the request's SMART launch bound a patient, it must be
    /// that patient.
    pub(crate) patient: Option<String>,
    /// Who the app may have the `patient/` scopes for, added to what its
    /// standing grant allows already.
    pub(crate) patient_limit: PatientLimit,
    /// The Owner's acknowledgement that they recognise this app and its
    /// redirect address. Required (not defaulted) so a client that has not been
    /// updated to show the warning cannot approve a `new` or `changed` prompt by
    /// omission; it is ignored when the prompt carries no warning.
    pub(crate) acknowledged_registration_change: bool,
    /// The Owner's acknowledgement that the approval gives somebody `patient/`
    /// access beyond what it names: what the app already holds, to a patient
    /// it adds, or a scope it adds, to the patients the app is already allowed
    /// for. Required (not defaulted), as the registration's is, so a card that
    /// doesn't show as much cannot approve by omission; it is ignored when
    /// the approval does neither.
    pub(crate) acknowledged_patient_access_widening: bool,
}

/// The `409` an approval is refused with, writing nothing: one of these
/// bodies, told apart by its `error`. Only the spec reads it; each is rendered
/// from its own [`AuthorizationServerError`] variant.
#[derive(ToSchema)]
#[serde(untagged)]
#[allow(dead_code)]
pub(crate) enum OAuthConsentApprovalConflictBody {
    /// The approval steps outside the app's registration without the
    /// Owner's acknowledgement.
    RegistrationNotAcknowledged(RegistrationNotAcknowledgedBody),
    /// The approval names a patient other than the one the request's SMART
    /// launch binds.
    LaunchPatientMismatch(LaunchPatientMismatchBody),
    /// The approval would give somebody `patient/` access beyond what it
    /// names without the Owner's acknowledgement.
    PatientAccessWideningNotAcknowledged(PatientAccessWideningNotAcknowledgedBody),
    /// The approval's token is for a patient outside the limit it approves.
    PatientOutsideApprovedLimit(PatientOutsideApprovedLimitBody),
    /// The approval grants a `patient/` scope and names no patient for its
    /// token.
    PatientNotNamed(PatientNotNamedBody),
}

/// `POST /authorization/oauth-consents/{id}/approve` — the Owner approves a
/// consent prompt, granting a (narrowed) scope set and minting the authorization code the
/// polling endpoint hands back to the client. Gated by [`LiveConsentDecider`]
/// (scope `wildflower/AuthorizationRequest.u`), which also carries the approver's
/// own scopes: an approval delegating a resource scope beyond them is rejected
/// with a `403`. Approving a prompt whose client, redirect, or scopes are
/// outside the current registration without
/// [`acknowledged_registration_change`](ApproveOAuthConsentBody::acknowledged_registration_change)
/// is rejected with a `409` and writes nothing, as is an approval naming a
/// patient other than the one the request's SMART launch binds, one naming a
/// patient outside its own limit, one granting a `patient/` scope and naming
/// no patient, and one that would give somebody `patient/` access beyond what
/// it names without
/// [`acknowledged_patient_access_widening`](ApproveOAuthConsentBody::acknowledged_patient_access_widening).
/// The write
/// scope lives in the consent capability's `approve_oauth_consent`.
///
/// The answers:
///
/// - `200`, `"status":"approved"`: the code is issued; `redirect` is the
///   app's callback carrying it and the app's `state`, for the card to leave
///   for.
/// - `200`, `"status":"denied"`: nothing was granted, the requesting
///   browser's session has ended, or the app was disabled since; the request
///   is denied and `redirect` carries `access_denied`.
/// - `403`: the approver lacks an approval scope, or a ticked resource scope
///   is beyond their own grant. Nothing is written.
/// - `409`: the registration change wasn't acknowledged, the body names a
///   patient other than the one the launch bound or outside its own limit, or
///   none for a `patient/` scope, or access it gives patients it doesn't name
///   wasn't acknowledged. Nothing is written.
/// - `404`: no live code-flow prompt has this id.
#[utoipa::path(
    post,
    tag = "Owner consent",
    path = "/oauth-consents/{id}/approve",
    params(("id" = String, Path, description = "The authorization request's id")),
    request_body = ApproveOAuthConsentBody,
    responses(
        (status = 200, description = "The request is decided: `approved` with the app's callback carrying the code, or `denied` with the callback carrying `access_denied` when nothing was granted, the requesting browser's session has ended or the app was disabled since", body = ConsentResult),
        (status = 403, description = "The caller's token lacks an approval scope, or a ticked resource scope is beyond the approver's own grant; nothing is written", body = InsufficientScopeBody),
        (status = 404, description = "No pending code-flow request has that id", body = OAuthConsentNotFoundBody),
        (status = 409, description = "The registration change wasn't acknowledged, the body names a patient other than the one the launch bound or outside its own limit, or none for a `patient/` scope, or access it gives patients it doesn't name wasn't acknowledged; nothing is written", body = OAuthConsentApprovalConflictBody),
        (status = 500, description = "A store failed; logged, with no body"),
    ),
)]
pub(super) async fn handle_approve_oauth_consent(
    consents: Scoped<LiveConsentDecider>,
    Path(id): Path<String>,
    Json(body): Json<ApproveOAuthConsentBody>,
) -> Result<Json<ConsentResult>, AuthorizationServerError> {
    let outcome = consents.approve_oauth_consent(
        &id,
        ApproveOAuthConsentInput {
            owner_approved_scopes: body.approved_scopes,
            // An empty id names nobody.
            patient: body.patient.filter(|patient| !patient.is_empty()),
            patient_limit: body.patient_limit,
            acknowledged_registration_change: body.acknowledged_registration_change,
            acknowledged_patient_access_widening: body.acknowledged_patient_access_widening,
        },
        generate_authorization_code,
        Utc::now(),
    )?;
    Ok(Json(outcome.into()))
}
