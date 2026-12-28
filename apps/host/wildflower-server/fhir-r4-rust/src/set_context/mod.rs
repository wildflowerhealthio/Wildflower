//! `POST /$set-context` — HALO's
//! [`$set-context`](https://simplifier.net/guide/halo/Home/FHIR-Artifacts/Operation-set-context)
//! operation, mounted ahead of HFS (see [`lib.rs`](crate)). It mints a SMART
//! App Launch for the OAuth client registered for a HALO catalog app and
//! answers its `launchID`, which the launcher puts in the app's launch URL
//! and the app hands to `/oauth/authorize`. The launch is the authorization
//! server's, minted through the [`AppLaunchMinter`] port, so its lifetime,
//! single use and consumption are those of its launch contexts.
//!
//! Served at the system level only, and gated on the `wildflower/launch`
//! umbrella by [`Scoped<AppLauncher>`], which runs before the body is read:
//! an under-scoped caller learns nothing about an `appID`. The parameters
//! served and refused, and where this departs from HALO's definition, are in
//! this crate's `docs/Capability Statement.md`.

pub(crate) mod app_launch_minter;
mod requested_launch;

use std::sync::Arc;

use axum::body::Bytes;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Json, Response};
use helios_fhir::r4::Resource;
use serde_json::{json, Value};
use wildflowerhealthio_scope_capabilities::{
    insufficient_scope, FixedScopeCapability, MissingScopes, ScopeClaims, Scoped,
};
use wildflowerhealthio_scopes::Scope;

use self::app_launch_minter::{AppLaunchMinter, MintAppLaunchError};
use self::requested_launch::RequestedLaunch;

/// HALO's canonical URL for the `$set-context` OperationDefinition, which the
/// CapabilityStatement cites.
pub(crate) const SET_CONTEXT_DEFINITION: &str =
    "http://fhir.infoway-inforoute.ca/io/HALO/OperationDefinition/set-context";

/// State threaded to the `$set-context` handler, which reaches it only
/// through [`AppLauncher`].
#[derive(Clone)]
pub(crate) struct SetContextState {
    /// Mints each launch.
    pub app_launch_minter: Arc<dyn AppLaunchMinter>,
    /// The server's FHIR base, its bare origin, which an absolute `patient`
    /// reference must start with.
    pub fhir_base: String,
}

/// Mint a launch: `Scoped<AppLauncher>` in the `$set-context` handler, gated
/// by the `wildflower/launch` umbrella, the scope `POST /apps/{id}` takes. It
/// is a known scope, so the `wildflower/*` resource wildcard doesn't cover it.
pub(crate) struct AppLauncher {
    app_launch_minter: Arc<dyn AppLaunchMinter>,
    fhir_base: String,
}

impl FixedScopeCapability for AppLauncher {
    type State = SetContextState;
    type Claims = ScopeClaims;
    type Error = InsufficientScope;

    fn required_scopes() -> Vec<Scope> {
        vec![Scope::any_scoped_app_launch()]
    }

    fn build(state: SetContextState) -> Self {
        AppLauncher {
            app_launch_minter: state.app_launch_minter,
            fhir_base: state.fhir_base,
        }
    }
}

impl AppLauncher {
    /// Mint the launch `requested` asks for, and return its `launch` value.
    fn mint(&self, requested: &RequestedLaunch) -> Result<String, MintAppLaunchError> {
        self.app_launch_minter
            .mint_app_launch(&requested.app_id, requested.patient_id.as_deref())
    }
}

/// The `403` for a token that doesn't cover `wildflower/launch`: the shared
/// body naming the missing scope, and nothing about the request.
pub(crate) struct InsufficientScope(MissingScopes);

impl From<MissingScopes> for InsufficientScope {
    fn from(missing_scopes: MissingScopes) -> Self {
        InsufficientScope(missing_scopes)
    }
}

impl IntoResponse for InsufficientScope {
    fn into_response(self) -> Response {
        insufficient_scope(self.0.into_rendered())
    }
}

/// `POST /$set-context`: read the request's `Parameters`, mint the launch it
/// asks for, and answer HALO's output `Parameters`: `200` with `launchID` and
/// an informational `outcome`, or an error `outcome` alone, `400` for a
/// request this server refuses and `500` when the launch can't be recorded.
pub(crate) async fn set_context_handler(launcher: Scoped<AppLauncher>, body: Bytes) -> Response {
    let parameters = match serde_json::from_slice::<Resource>(&body) {
        Ok(Resource::Parameters(parameters)) => parameters,
        Ok(_) => return refused_body("The body must be a FHIR `Parameters` resource."),
        Err(error) => {
            return refused_body(&format!(
                "The body must be a FHIR `Parameters` resource: {error}"
            ))
        }
    };
    let requested = match RequestedLaunch::try_from_parameters(&parameters, &launcher.fhir_base) {
        Ok(requested) => requested,
        Err(refusal) => {
            return refused(
                StatusCode::BAD_REQUEST,
                refusal.issue_code(),
                &refusal.text(),
            )
        }
    };
    match launcher.mint(&requested) {
        Ok(launch_id) => minted(launch_id),
        Err(MintAppLaunchError::NoClient) => refused(
            StatusCode::BAD_REQUEST,
            "not-found",
            "No app with this `appID` is registered on this server.",
        ),
        Err(MintAppLaunchError::SeveralClients) => refused(
            StatusCode::BAD_REQUEST,
            "multiple-matches",
            "More than one client is registered for this `appID`, so the launch can't be bound to one.",
        ),
        Err(MintAppLaunchError::MinterFailed(error)) => {
            tracing::error!(%error, "$set-context: the launch couldn't be recorded");
            refused(
                StatusCode::INTERNAL_SERVER_ERROR,
                "exception",
                "The launch couldn't be recorded.",
            )
        }
    }
}

/// `200` with the minted `launchID` and an informational `outcome`.
fn minted(launch_id: String) -> Response {
    output_parameters(
        StatusCode::OK,
        vec![
            json!({ "name": "launchID", "valueString": launch_id }),
            outcome_parameter("information", "informational", "Context set."),
        ],
    )
}

/// `400` for a body that isn't a FHIR `Parameters`.
fn refused_body(text: &str) -> Response {
    refused(StatusCode::BAD_REQUEST, "structure", text)
}

/// `status` with an error `outcome` of `IssueType` `code`, saying `text`.
fn refused(status: StatusCode, code: &str, text: &str) -> Response {
    output_parameters(status, vec![outcome_parameter("error", code, text)])
}

/// The `outcome` output parameter: an `OperationOutcome` with one issue.
fn outcome_parameter(severity: &str, code: &str, text: &str) -> Value {
    json!({
        "name": "outcome",
        "resource": {
            "resourceType": "OperationOutcome",
            "issue": [{
                "severity": severity,
                "code": code,
                "details": { "text": text },
            }],
        },
    })
}

/// `status` with an output `Parameters` holding `parameter`.
fn output_parameters(status: StatusCode, parameter: Vec<Value>) -> Response {
    (
        status,
        Json(json!({ "resourceType": "Parameters", "parameter": parameter })),
    )
        .into_response()
}
