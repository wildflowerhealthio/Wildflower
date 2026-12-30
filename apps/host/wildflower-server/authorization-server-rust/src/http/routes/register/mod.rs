//! Owner-scoped client registration: `/register`, the RFC 7591 registration
//! endpoint, and `/register/{clientId}`, each client's RFC 7592 client
//! configuration endpoint. One module per route handler (`create`,
//! `get_by_id`, `delete_by_id`); `openapi_router()` is the only path table.
//!
//! Where these routes depart from the RFCs:
//!
//! - **A request may name its `client_id`.** An app that compiles its id in,
//!   as the HALO catalog lists it, is registered under that id; without one
//!   the server mints one.
//! - **The Owner's bearer is the only credential.** Every route takes a
//!   `wildflower/Client.*` scope through `Scoped<…>`, in place of RFC 7591's
//!   initial access token and RFC 7592's registration access token, so no
//!   response carries a `registration_access_token`.
//! - **No `PUT`.** A registration is read or deleted, never updated here.
//! - **Public clients only.** `token_endpoint_auth_method` must be `none`.
//! - **No custom-scheme redirects.** RFC 7591 §5 also permits a redirect URI
//!   in an app's own scheme (`exampleapp://…`), which is refused here, as at
//!   `/oauth/authorize`. The rest is what §5 requires: `https`, or `http`
//!   only to the local machine (`localhost`, `127.0.0.0/8` or `[::1]`).
//! - **An unknown client is a `404`**, not RFC 7592's `401`, which the
//!   Owner's UI would read as its own session ending.
//! - **A deleted `client_id` can still ask at `/oauth/authorize`.** RFC 7592
//!   §2.3 has a delete keep the id from being used there. Here an id with no
//!   row is trusted on first use, so the request goes to the Owner as a new
//!   app's, and gets nothing unless they approve it. At `/oauth/token` the id
//!   is refused as an unknown client.

/// `POST /register`, and the [`ClientInformationResponse`](create::ClientInformationResponse)
/// all three routes answer with.
mod create;
/// `DELETE /register/{clientId}`.
mod delete_by_id;
/// `GET /register/{clientId}`.
mod get_by_id;

use std::sync::Arc;

use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::http::state::AuthorizationServerState;

/// The `/register` route table, as an `OpenApiRouter` so the spec is
/// collected from the routes that serve traffic: `POST /register` registers,
/// and `/register/{clientId}` answers both `GET` and `DELETE`.
pub(crate) fn openapi_router() -> OpenApiRouter<Arc<AuthorizationServerState>> {
    OpenApiRouter::new()
        .routes(routes!(create::handle_register_client))
        .routes(routes!(
            get_by_id::handle_get_client,
            delete_by_id::handle_delete_client
        ))
}
