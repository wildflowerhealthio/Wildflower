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
//! - **No plain `http` off loopback.** A redirect URI is `https`, or `http`
//!   only to `localhost`, `127.0.0.0/8` or `[::1]`; RFC 7591 leaves this to
//!   the server.
//! - **An unknown client is a `404`**, not RFC 7592's `401`, which the
//!   Owner's UI would read as its own session ending.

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
