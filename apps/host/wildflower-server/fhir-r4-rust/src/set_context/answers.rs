//! `$set-context`'s answers: HALO's output `Parameters`, as FHIR JSON,
//! holding the minted `launchID` or an error `outcome` alone.

use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};

/// The media type of every `$set-context` answer, as HFS answers FHIR JSON.
pub(super) const FHIR_JSON: &str = "application/fhir+json";

/// `200` with the minted `launchID` and an informational `outcome`.
pub(super) fn minted(launch_id: String) -> Response {
    output_parameters(
        StatusCode::OK,
        vec![
            json!({ "name": "launchID", "valueString": launch_id }),
            outcome_parameter("information", "informational", "Context set."),
        ],
    )
}

/// `400` for a body that isn't a FHIR `Parameters`.
pub(super) fn refused_body(text: &str) -> Response {
    refused(StatusCode::BAD_REQUEST, "structure", text)
}

/// `status` with an error `outcome` of `IssueType` `code`, saying `text`.
pub(super) fn refused(status: StatusCode, code: &str, text: &str) -> Response {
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
