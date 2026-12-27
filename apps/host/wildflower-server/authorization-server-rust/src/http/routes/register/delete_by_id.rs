//! `DELETE /authorization/register/{clientId}`: delete a client at its RFC
//! 7592 client configuration endpoint, and with it everything it holds.

use axum::extract::Path;
use axum::http::StatusCode;
use chrono::Utc;

use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::capabilities::Scoped;
use crate::http::errors::{ClientNotFoundBody, ServerDefinedClientBody};
use crate::live_bindings::LiveClientsDeleter;

/// `DELETE /authorization/register/{clientId}` — delete the client: its
/// grants are deleted, its refresh-token families expired and its revocation
/// epoch moved to now, so nothing it was issued works again. `204 No
/// Content`; `404` when no client has the id; `403 ServerDefinedClient` for a
/// client the server defines. Acquired through [`LiveClientsDeleter`] (scope
/// `wildflower/Client.d`), which owns the whole cascade.
#[utoipa::path(
    delete,
    tag = "Access management",
    path = "/register/{clientId}",
    params(("clientId" = String, Path, description = "The client's `client_id`, percent-encoded")),
    responses(
        (status = 204, description = "The client is deleted, with every grant and token it held"),
        (status = 403, description = "The client is server-defined (this body), or the caller's token lacks `wildflower/Client.d` (the shared insufficient-scope body)", body = ServerDefinedClientBody),
        (status = 404, description = "No client with that id", body = ClientNotFoundBody),
        (status = 500, description = "A store failed; logged, with no body"),
    ),
)]
pub(super) async fn handle_delete_client_registration(
    clients: Scoped<LiveClientsDeleter>,
    Path(client_id): Path<String>,
) -> Result<StatusCode, AuthorizationServerError> {
    clients.delete(&client_id, Utc::now())?;
    Ok(StatusCode::NO_CONTENT)
}
