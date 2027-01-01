//! The session gate on `/authorization` ([`require_valid_session`]), and the
//! token-to-claims pipeline it shares with the host's bearer gate: a request
//! is admitted only with a valid, unrevoked `Authorization: Bearer` access
//! token for this server; any other request is a `401` with a bearer
//! challenge, stamped with why.

use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{header, HeaderMap};
use axum::middleware::Next;
use axum::response::Response;
use wildflowerhealthio_shared_structures::request_caller::{RequestCaller, RequestRefusal};

use crate::domain::access_token::VerifiedClaims;
use crate::http::errors;
use crate::http::state::AuthorizationServerState;
use crate::live_bindings::{FromState, LiveTokenVerifier};

/// The `/authorization` authN gate: verify the request carries a **valid, non-revoked**
/// bearer token and stash the resulting [`VerifiedClaims`]
/// in the request's extensions for the scope-gated capability extractors
/// (`domain::capabilities`) to read — a missing/invalid token is a `401`.
///
/// This layer only proves *who* the caller is (authN);
/// *what* they may do (authZ) is decided per-route by the `Scoped<…>` extractor,
/// which reads these claims and checks the covering scope, returning a `403`
/// with the missing scopes on failure. An Owner token (covering
/// [`WILDFLOWER_WIDEST_SCOPES`](crate::WILDFLOWER_WIDEST_SCOPES)) still covers
/// every per-resource scope, so it passes every gate.
///
/// This is one of the **pair** of claims-inserting authN gates (see
/// `docs/Authorization/Scope-Gated Endpoints How-To.md`, "Wiring the claims"):
/// this one guards the authorization server's own `/authorization` router and inserts the domain
/// [`VerifiedClaims`]; its sibling
/// [`authorization_server_auth_middleware`](super::authorization_server_auth_middleware)
/// wraps the host's downstream slice routers and inserts the framework-neutral
/// `ScopeClaims`. Both run the same [`verify_request_claims`] pipeline.
///
/// Both also stamp the verified OAuth client on the response as a
/// [`RequestCaller`] extension, so the host can say which app is
/// using the server over the tunnel. The `401`s [`verify_request_claims`]
/// answers instead carry a [`RequestRefusal`] saying why.
pub async fn require_valid_session(
    State(state): State<Arc<AuthorizationServerState>>,
    headers: HeaderMap,
    mut req: Request<Body>,
    next: Next,
) -> Response {
    let claims = match verify_request_claims(&state, &headers, "require_valid_session failed") {
        Ok(claims) => claims,
        Err(response) => return *response,
    };
    let caller = RequestCaller {
        client_id: claims.subject.clone(),
    };
    // Hand the verified claims (incl. the `scope` claim) to the handler layer.
    // The scope-gated extractors read them from here rather than re-verifying —
    // authN runs exactly once, at this layer.
    req.extensions_mut().insert(claims);
    let mut response = next.run(req).await;
    // Name the verified caller on the response, for the host's forwarded-request
    // observer (see `wildflowerhealthio_shared_structures::request_caller`).
    response.extensions_mut().insert(caller);
    response
}

/// The shared authN pipeline both claims-inserting gates run: extract the
/// `Authorization: Bearer` access token, verify it through the
/// [`TokenVerifier`](crate::domain::capabilities::session::TokenVerifier)
/// (signature, `iss`/`aud` against the server's origin, revocation), and map
/// each failure to its response — a missing token is a `401` stamped
/// [`RequestRefusal::MissingToken`], a verify failure whatever [`errors::verify_error_response`] maps it to (a rejected
/// or revoked token's `401` stamped with that refusal). Extracted so
/// [`require_valid_session`] and
/// [`authorization_server_auth_middleware`](super::authorization_server_auth_middleware)
/// cannot drift in how a token becomes claims; they differ only in the extension
/// type they insert (and the bearer gate's exempt paths).
///
/// The error is the prepared failure `Response`, boxed so the happy-path `Ok`
/// stays small (the `Response` is large — `clippy::result_large_err`).
pub(crate) fn verify_request_claims(
    state: &Arc<AuthorizationServerState>,
    headers: &HeaderMap,
    log_context: &'static str,
) -> Result<VerifiedClaims, Box<Response>> {
    let Some(token) = try_bearer_token_from_headers(headers) else {
        return Err(Box::new(errors::unauthorized(RequestRefusal::MissingToken)));
    };
    // The token must name the server's origin. See
    // `docs/Origins/Explanation.md`.
    LiveTokenVerifier::from_state(state)
        .verify(token)
        .map_err(|e| Box::new(errors::verify_error_response(log_context, e)))
}

/// Extract the access token from the request's `Authorization: Bearer` header —
/// the only credential the server accepts. The scheme match is
/// case-insensitive; `None` when the header is absent, not UTF-8, or another
/// scheme. The returned slice borrows the header, so a request pays no
/// per-request JWT copy on the way to verification.
pub fn try_bearer_token_from_headers(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let prefix = "bearer ";
    // Case-insensitive prefix check against just the scheme bytes — avoids
    // lowercasing (and reallocating) the whole header, which carries the
    // full JWT. The returned slice borrows the header, so no copy is made.
    if !value
        .get(..prefix.len())
        .is_some_and(|p| p.eq_ignore_ascii_case(prefix))
    {
        return None;
    }
    Some(value[prefix.len()..].trim())
}
