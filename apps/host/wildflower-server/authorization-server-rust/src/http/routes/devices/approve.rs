//! `POST /authorization/devices/{userCode}/approve`: the Owner approves a device
//! or a browser pairing at the device page.

use axum::extract::Path;
use axum::Json;
use chrono::Utc;
use wildflowerhealthio_scope_capabilities::InsufficientScopeBody;

use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::capabilities::{ApproveDeviceConsentInput, Scoped};
use crate::domain::grant::PatientLimit;
use crate::http::errors::{DeviceConsentApprovalConflictBody, DeviceConsentNotFoundBody};
use crate::http::wire_representations::{ApproveBody, ConsentResult, PolledConsentResult};
use crate::live_bindings::LiveConsentDecider;

/// `POST /authorization/devices/{userCode}/approve` — the Owner approves a device-code
/// consent prompt, granting the (expanded) scope set and leaving a standing
/// device grant. Gated by [`LiveConsentDecider`] (scope
/// `wildflower/AuthorizationRequest.u`), which also carries the approver's own
/// scopes: an approval delegating a resource scope beyond them is rejected with
/// a `403`. An approval whose token patient is outside the limit it names, or
/// that grants a `patient/` scope and names none, is a `409`. The write scope
/// lives in the consent capability's `approve_device_consent`.
#[utoipa::path(
    post,
    tag = "Owner consent",
    path = "/devices/{userCode}/approve",
    params(("userCode" = String, Path, description = "The code the device page shows")),
    request_body = ApproveBody,
    responses(
        (status = 200, description = "The request is decided: `approved`, or `denied` when nothing was left to grant", body = PolledConsentResult),
        (status = 403, description = "The caller's token lacks an approval scope, or a ticked resource scope is beyond the approver's own grant; nothing is written", body = InsufficientScopeBody),
        (status = 404, description = "No pending device or pairing request has that user code", body = DeviceConsentNotFoundBody),
        (status = 409, description = "The body names a patient outside its own limit, or grants a `patient/` scope naming no patient; nothing is written", body = DeviceConsentApprovalConflictBody),
        (status = 500, description = "A store failed; logged, with no body"),
    ),
)]
pub(super) async fn handle_approve_device_consent(
    consents: Scoped<LiveConsentDecider>,
    Path(user_code): Path<String>,
    Json(body): Json<ApproveBody>,
) -> Result<Json<ConsentResult>, AuthorizationServerError> {
    let outcome = consents.approve_device_consent(
        &user_code,
        ApproveDeviceConsentInput {
            owner_approved_scopes: body.approved_scopes,
            // An empty id names nobody.
            patient: body.patient.filter(|patient| !patient.is_empty()),
            patient_limit: body.patient_limit.unwrap_or_else(PatientLimit::nobody),
            device_name: body.device_name,
        },
        Utc::now(),
    )?;
    Ok(Json(outcome.into()))
}
