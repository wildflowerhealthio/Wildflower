//! `GET /metadata` override mounted ahead of HFS: HFS's own
//! CapabilityStatement, with the system-level operations this crate serves
//! ahead of HFS added to its `rest[0].operation`, `$set-context` today. HFS
//! can't list an operation it doesn't serve, so the statement is read from
//! HFS in-process, through [`crate::delegate`], and amended.

use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode, Uri};
use axum::response::Response;
use axum::Router;
use serde_json::{json, Value};

use crate::delegate::{delegate_get, internal_error, read_json};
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
/// `$set-context` added to the operations its CapabilityStatement lists. An
/// answer other than a `200` is passed on as it is, and one with no
/// `rest[0].operation` gains nothing.
pub(crate) async fn capability_statement_handler(
    State(state): State<CapabilityStatementState>,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let path_and_query = uri
        .path_and_query()
        .map_or("/metadata", |path_and_query| path_and_query.as_str());
    let hfs_response = delegate_get(&state.hfs_router, path_and_query, &headers).await;
    if hfs_response.status() != StatusCode::OK {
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
