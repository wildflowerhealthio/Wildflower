//! `POST /authorization/resets` — start the server's access over. Acquired
//! through the [`LiveAccessResetter`] facade (scopes `wildflower/Grant.d`,
//! `wildflower/Token.d`, `wildflower/BrowserSession.d` and
//! `wildflower/Client.d`). The body names which reset,
//! `{ "reset": "approvals" }` or `{ "reset": "approvals_and_apps" }` (see
//! [`AccessReset`]), and the answer is `204`. A bearer issued to a client,
//! the caller's included, is ended by it, so such a caller's next call is a
//! `401`. The caller's browser session, the `sid` its token carries, is kept
//! with what it holds: a caller presenting that session's cookie as its
//! bearer keeps working.

use std::sync::Arc;

use axum::http::StatusCode;
use axum::Json;
use chrono::Utc;
use serde::Deserialize;
use utoipa::ToSchema;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;
use wildflowerhealthio_scope_capabilities::Authenticated;

use crate::domain::access_reset::AccessReset;
use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::capabilities::Scoped;
use crate::http::state::AuthorizationServerState;
use crate::live_bindings::{LiveAccessResetter, LiveSessionReader};

/// The `/resets` route table, as an `OpenApiRouter` so the spec is collected
/// from the route that serves traffic.
pub(crate) fn openapi_router() -> OpenApiRouter<Arc<AuthorizationServerState>> {
    OpenApiRouter::new().routes(routes!(handle_create_reset))
}

/// Wire body of `POST /authorization/resets`: which reset to carry out.
#[derive(Debug, Deserialize, ToSchema)]
struct ResetRequest {
    /// How far the reset goes: `approvals`, or `approvals_and_apps`.
    reset: AccessReset,
}

/// `POST /authorization/resets`, through `Scoped<LiveAccessResetter>`: carry
/// out the reset the body names, keeping the browser session the caller's
/// token was minted under, which `Authenticated<LiveSessionReader>` reads from
/// the caller's own claims. `204 No Content`; every bearer issued to a client
/// before it, the caller's included, is refused from then on, while the
/// caller's browser session keeps what it holds. A `500` can come after the
/// write committed, from a failed epoch move in the second round (see
/// [`AccessResetter::reset`](crate::domain::capabilities::access::resets::AccessResetter::reset)
/// for what a retry can't finish then).
#[utoipa::path(
    post,
    tag = "Access management",
    path = "/resets",
    request_body = ResetRequest,
    responses(
        (status = 204, description = "The server's access is started over: a caller holding a bearer issued to a client signs in again, and the caller's browser session is kept"),
        (status = 400, description = "The body isn't JSON; nothing is reset"),
        (status = 422, description = "The body names no reset, or one that doesn't exist; nothing is reset"),
        (status = 500, description = "A store failed; logged, with no body. After the write committed, a failed revocation-epoch move answers this too: the rows are already reset, and for an app the deeper reset removed, an access token issued to it between the first epoch move and the write works until it expires, at most 15 minutes, unless it sits under a browser session the reset revoked"),
    ),
)]
async fn handle_create_reset(
    access_resetter: Scoped<LiveAccessResetter>,
    caller: Authenticated<LiveSessionReader>,
    Json(request): Json<ResetRequest>,
) -> Result<StatusCode, AuthorizationServerError> {
    access_resetter.reset(request.reset, caller.sid(), Utc::now())?;
    Ok(StatusCode::NO_CONTENT)
}
