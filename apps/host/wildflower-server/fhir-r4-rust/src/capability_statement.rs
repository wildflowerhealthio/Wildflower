//! `GET /metadata` override mounted ahead of HFS: HFS's own
//! CapabilityStatement, with the system-level operations this crate serves
//! ahead of HFS added to its `rest[0].operation`, `$set-context` today. HFS
//! can't list an operation it doesn't serve, so the statement is read from
//! HFS in-process and amended.

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, StatusCode, Uri};
use axum::response::Response;
use axum::Router;
use serde_json::{json, Value};
use tower::ServiceExt;

use crate::delegate::{internal_error, read_json};
use crate::set_context::SET_CONTEXT_DEFINITION;

/// Upper bound on bytes buffered from HFS's CapabilityStatement, which lists
/// every resource type's interactions and search parameters.
const MAX_CAPABILITY_STATEMENT_BYTES: usize = 32 * 1024 * 1024;

/// State threaded to the `/metadata` handler: a clone of HFS's router, to
/// read its CapabilityStatement from.
#[derive(Clone)]
pub(crate) struct CapabilityStatementState {
    pub hfs_router: Router,
}

/// `GET /metadata`: HFS's answer to the same request, its headers kept, with
/// `$set-context` added to the operations its CapabilityStatement lists. The
/// caller's `Accept` and `_format` reach HFS. An answer other than a JSON
/// `200` (a statement in XML, say) is passed on as HFS gave it, and one with
/// no `rest[0].operation` gains nothing. HFS is asked for its answer
/// uncompressed, so it can be read; the route's own compression layer
/// compresses the amended one for a caller that accepts it.
pub(crate) async fn capability_statement_handler(
    State(state): State<CapabilityStatementState>,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let hfs_response = hfs_capability_statement(&state.hfs_router, uri, headers).await;
    if hfs_response.status() != StatusCode::OK || !is_json(hfs_response.headers()) {
        return hfs_response;
    }
    let (mut parts, body) = hfs_response.into_parts();
    let mut statement = match read_json(Response::new(body), MAX_CAPABILITY_STATEMENT_BYTES).await {
        Ok(statement) => statement,
        Err(response) => return response,
    };
    if let Some(operations) = statement
        .pointer_mut("/rest/0/operation")
        .and_then(Value::as_array_mut)
    {
        operations.push(json!({
            "name": "set-context",
            "definition": SET_CONTEXT_DEFINITION,
        }));
    }
    let body = match serde_json::to_vec(&statement) {
        Ok(body) => body,
        Err(error) => {
            return internal_error(&format!("failed to write the CapabilityStatement: {error}"))
        }
    };
    parts.headers.remove(header::CONTENT_LENGTH);
    Response::from_parts(parts, body.into())
}

/// HFS's answer to `GET` `uri` with the caller's `headers`, bar
/// `Accept-Encoding`, so it comes back uncompressed.
async fn hfs_capability_statement(hfs_router: &Router, uri: Uri, headers: HeaderMap) -> Response {
    let mut request = Request::new(Body::empty());
    *request.uri_mut() = uri;
    *request.headers_mut() = headers;
    request.headers_mut().remove(header::ACCEPT_ENCODING);
    match hfs_router.clone().oneshot(request).await {
        Ok(response) => response,
        Err(infallible) => match infallible {},
    }
}

/// Whether HFS answered JSON (`application/fhir+json` or `application/json`).
fn is_json(headers: &HeaderMap) -> bool {
    headers
        .get(header::CONTENT_TYPE)
        .and_then(|content_type| content_type.to_str().ok())
        .is_some_and(|content_type| content_type.contains("json"))
}
