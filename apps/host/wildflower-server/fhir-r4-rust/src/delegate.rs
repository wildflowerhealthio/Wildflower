//! In-process re-drive of HFS's router — delegates through HFS's own handlers
//! so SMART v2 scope enforcement stays in the path. Sub-requests carry the
//! caller's headers except those about the caller's own response
//! ([`HEADERS_WITHHELD_FROM_SUB_REQUESTS`]), so sub-responses are always whole,
//! identity-encoded FHIR JSON.

use axum::body::{to_bytes, Body};
use axum::http::header::{
    ACCEPT, ACCEPT_ENCODING, IF_MATCH, IF_MODIFIED_SINCE, IF_NONE_MATCH, IF_RANGE,
    IF_UNMODIFIED_SINCE, RANGE,
};
use axum::http::{HeaderMap, HeaderName, Request, StatusCode};
use axum::response::{IntoResponse, Json, Response};
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;

/// The caller's headers that are about the operation's own response, which no
/// sub-response is: its content negotiation (`Accept` is pinned to FHIR JSON
/// and `Accept-Encoding` dropped, so a sub-response is identity-encoded FHIR
/// JSON) and its conditional and range requests (RFC 9110 §13.1 and §14.2),
/// whose validators can only be about the operation's response. Every other
/// header (`Authorization`, `Prefer`, `Host`, the forwarding and tenant
/// headers) is the sub-request's too.
const HEADERS_WITHHELD_FROM_SUB_REQUESTS: [HeaderName; 8] = [
    ACCEPT,
    ACCEPT_ENCODING,
    IF_MATCH,
    IF_NONE_MATCH,
    IF_MODIFIED_SINCE,
    IF_UNMODIFIED_SINCE,
    IF_RANGE,
    RANGE,
];

pub(crate) async fn delegate_get(
    router: &Router,
    path_and_query: &str,
    headers: &HeaderMap,
) -> Response {
    let mut builder = Request::builder().method("GET").uri(path_and_query);
    for (name, value) in headers {
        if HEADERS_WITHHELD_FROM_SUB_REQUESTS.contains(name) {
            continue;
        }
        builder = builder.header(name, value);
    }
    builder = builder.header(ACCEPT, "application/fhir+json");
    let request = match builder.body(Body::empty()) {
        Ok(request) => request,
        Err(err) => return internal_error(&format!("failed to build sub-request: {err}")),
    };
    match router.clone().oneshot(request).await {
        Ok(response) => response,
        Err(infallible) => match infallible {},
    }
}

/// Buffer and JSON-parse a delegated sub-response body (up to `max_bytes`),
/// mapping I/O or parse failures to a `500` OperationOutcome.
pub(crate) async fn read_json(response: Response, max_bytes: usize) -> Result<Value, Response> {
    let bytes = to_bytes(response.into_body(), max_bytes)
        .await
        .map_err(|err| internal_error(&format!("failed to read sub-response body: {err}")))?;
    serde_json::from_slice(&bytes)
        .map_err(|err| internal_error(&format!("failed to parse sub-response JSON: {err}")))
}

/// A `500` OperationOutcome for the (unexpected) case that a delegated
/// sub-response can't be read or parsed.
pub(crate) fn internal_error(diagnostics: &str) -> Response {
    operation_outcome(StatusCode::INTERNAL_SERVER_ERROR, "exception", diagnostics)
}

/// A `404` OperationOutcome for a request that names no resource.
pub(crate) fn not_found(diagnostics: &str) -> Response {
    operation_outcome(StatusCode::NOT_FOUND, "not-found", diagnostics)
}

fn operation_outcome(status: StatusCode, code: &str, diagnostics: &str) -> Response {
    (
        status,
        Json(json!({
            "resourceType": "OperationOutcome",
            "issue": [{
                "severity": "error",
                "code": code,
                "diagnostics": diagnostics,
            }],
        })),
    )
        .into_response()
}
