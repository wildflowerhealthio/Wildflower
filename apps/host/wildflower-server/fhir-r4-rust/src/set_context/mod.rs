//! `POST /$set-context` — HALO's
//! [`$set-context`](https://simplifier.net/guide/halo/Home/FHIR-Artifacts/Operation-set-context)
//! operation, mounted ahead of HFS (see [`lib.rs`](crate)). It mints a SMART
//! App Launch for the OAuth client registered under a HALO catalog app's id
//! (its `software_id`) and answers its `launchID`, which the launcher puts in
//! the app's launch URL and the app hands to `/oauth/authorize`. The launch is
//! the authorization server's, minted through the [`SoftwareIdLaunchMinter`]
//! port, so its lifetime, single use and consumption are those of its launch
//! contexts.
//!
//! Served at the system level only, by `POST` only, and gated on the
//! `wildflower/launch` umbrella by [`Scoped<AppLauncher>`], which runs before
//! the body is read: an under-scoped caller learns nothing about an app id.
//! The body is read up to [`MAX_SET_CONTEXT_BODY_BYTES`]. The parameters
//! served and refused, each answer's status, and where this departs from
//! HALO's definition, are in this crate's `docs/Capability Statement.md`.

mod requested_launch;
pub(crate) mod software_id_launch_minter;

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::rejection::BytesRejection;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use helios_fhir::r4::Resource;
use serde_json::{json, Value};
use wildflowerhealthio_scope_capabilities::{
    insufficient_scope, FixedScopeCapability, MissingScopes, ScopeClaims, Scoped,
};
use wildflowerhealthio_scopes::Scope;

use self::requested_launch::{RequestedLaunch, APP_ID};
use self::software_id_launch_minter::{SoftwareIdLaunchMinter, SoftwareIdLaunchRefusal};

/// HALO's canonical URL for the `$set-context` OperationDefinition (its
/// `url`), which the CapabilityStatement cites.
pub(crate) const SET_CONTEXT_DEFINITION: &str =
    "http://fhir.infoway-inforoute.ca/io/HALO/OperationDefinition/set-context";

/// Upper bound on a `$set-context` body. Its `Parameters` names one app; the
/// FHIR API's own limit is sized for bulk uploads.
pub(crate) const MAX_SET_CONTEXT_BODY_BYTES: usize = 64 * 1024;

/// The media type of every `$set-context` answer, as HFS answers FHIR JSON.
const FHIR_JSON: &str = "application/fhir+json";

/// State threaded to the `$set-context` handler, which reaches it only
/// through [`AppLauncher`].
#[derive(Clone)]
pub(crate) struct SetContextState {
    /// Mints each launch.
    pub software_id_launch_minter: Arc<dyn SoftwareIdLaunchMinter>,
}

/// Mint a launch: `Scoped<AppLauncher>` in the `$set-context` handler, gated
/// by the `wildflower/launch` umbrella, the scope `POST /apps/{id}` takes. It
/// is a known scope, so the `wildflower/*` resource wildcard doesn't cover it.
pub(crate) struct AppLauncher {
    software_id_launch_minter: Arc<dyn SoftwareIdLaunchMinter>,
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
            software_id_launch_minter: state.software_id_launch_minter,
        }
    }
}

impl AppLauncher {
    /// Mint the launch `requested` asks for, and return its `launch` value.
    fn mint(&self, requested: &RequestedLaunch) -> Result<String, SoftwareIdLaunchRefusal> {
        self.software_id_launch_minter
            .mint_launch_for_software_id(&requested.software_id)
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
/// an informational `outcome`, or an error `outcome` alone, with the status
/// the capability doc lists for each refusal.
pub(crate) async fn set_context_handler(
    launcher: Scoped<AppLauncher>,
    headers: HeaderMap,
    body: Result<Bytes, BytesRejection>,
) -> Response {
    if !is_json(&headers) {
        return refused(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "not-supported",
            "The body must be FHIR JSON (`application/fhir+json`).",
        );
    }
    let body = match body {
        Ok(body) => body,
        Err(rejection) if rejection.status() == StatusCode::PAYLOAD_TOO_LARGE => {
            return refused(
                StatusCode::PAYLOAD_TOO_LARGE,
                "too-long",
                &format!("The body may be at most {MAX_SET_CONTEXT_BODY_BYTES} bytes."),
            )
        }
        Err(rejection) => return refused(rejection.status(), "structure", &rejection.body_text()),
    };
    let parameters = match serde_json::from_slice::<Resource>(&body) {
        Ok(Resource::Parameters(parameters)) => parameters,
        Ok(_) => return refused_body("The body must be a FHIR `Parameters` resource."),
        Err(error) => {
            return refused_body(&format!(
                "The body must be a FHIR `Parameters` resource: {error}"
            ))
        }
    };
    let requested = match RequestedLaunch::try_from_parameters(&parameters) {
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
        Err(SoftwareIdLaunchRefusal::NoClient) => refused(
            StatusCode::NOT_FOUND,
            "not-found",
            &format!("No app with this `{APP_ID}` is registered on this server."),
        ),
        Err(SoftwareIdLaunchRefusal::SeveralClients) => refused(
            StatusCode::CONFLICT,
            "multiple-matches",
            &format!(
                "More than one client is registered for this `{APP_ID}`, so the launch can't be bound to one."
            ),
        ),
        Err(SoftwareIdLaunchRefusal::ClientDisabled) => refused(
            StatusCode::FORBIDDEN,
            "forbidden",
            &format!("The app with this `{APP_ID}` is disabled on this server."),
        ),
        Err(SoftwareIdLaunchRefusal::NotRecorded(error)) => {
            tracing::error!(%error, "$set-context: the launch wasn't recorded");
            refused(
                StatusCode::INTERNAL_SERVER_ERROR,
                "exception",
                "The launch wasn't recorded.",
            )
        }
    }
}

/// `405` for `$set-context` by any method but `POST`, naming `POST` in
/// `Allow`.
pub(crate) async fn set_context_method_not_allowed() -> Response {
    let mut response = refused(
        StatusCode::METHOD_NOT_ALLOWED,
        "not-supported",
        "`$set-context` is invoked by `POST`.",
    );
    response
        .headers_mut()
        .insert(header::ALLOW, HeaderValue::from_static("POST"));
    response
}

/// Whether the request's `Content-Type`, when it sends one, is JSON: FHIR's
/// `application/fhir+json` or plain `application/json`, with any parameters.
fn is_json(headers: &HeaderMap) -> bool {
    let Some(content_type) = headers.get(header::CONTENT_TYPE) else {
        return true;
    };
    let media_type = content_type
        .to_str()
        .unwrap_or_default()
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    media_type == FHIR_JSON || media_type == "application/json"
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

/// `status` with an output `Parameters` holding `parameter`, as FHIR JSON.
fn output_parameters(status: StatusCode, parameter: Vec<Value>) -> Response {
    let body = json!({ "resourceType": "Parameters", "parameter": parameter }).to_string();
    (
        status,
        [(header::CONTENT_TYPE, HeaderValue::from_static(FHIR_JSON))],
        body,
    )
        .into_response()
}
