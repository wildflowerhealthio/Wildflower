//! `DELETE /authorization/register/{clientId}`: delete a client at its RFC
//! 7592 client configuration endpoint, and with it everything it holds.

use axum::extract::Path;
use axum::http::StatusCode;
use chrono::Utc;

use wildflowerhealthio_scope_capabilities::Authenticated;

use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::capabilities::Scoped;
use crate::http::errors::{ClientNotFoundBody, ServerDefinedClientBody};
use crate::live_bindings::{LiveClientsDeleter, LiveSessionReader};

/// `DELETE /authorization/register/{clientId}` — delete the client and
/// everything it holds: its grants, authorization codes, requests and the
/// launch contexts bound to it are deleted, its refresh-token families expired and its revocation epoch moved
/// to now, so nothing it was issued works again, even for a client registered
/// again under the id. `204 No Content`; `404` when no client has the id;
/// `403 ServerDefinedClient` for a client the server defines, `403
/// HostEnsuredClient` for one the host ensures (the Launcher's, the
/// Authorization app's), and `403 OwnClient` for the client the caller's own
/// token was issued to. Acquired
/// through [`LiveClientsDeleter`] (scope `wildflower/Client.d`), which owns
/// the whole cascade; the caller's client comes from
/// `Authenticated<LiveSessionReader>`, which reads only the caller's own
/// claims.
#[utoipa::path(
    delete,
    tag = "Access management",
    path = "/register/{clientId}",
    params(("clientId" = String, Path, description = "The client's `client_id`, percent-encoded")),
    responses(
        (status = 204, description = "The client is deleted, with every grant and token it held"),
        (status = 403, description = "The client is server-defined (this body), or one the host ensures (`HostEnsuredClient`, the same shape), or is the caller's own (`OwnClient`, the same shape), or the caller's token lacks `wildflower/Client.d` (the shared insufficient-scope body)", body = ServerDefinedClientBody),
        (status = 404, description = "No client with that id", body = ClientNotFoundBody),
        (status = 500, description = "A store failed; logged, with no body"),
    ),
)]
pub(super) async fn handle_delete_client(
    clients: Scoped<LiveClientsDeleter>,
    caller: Authenticated<LiveSessionReader>,
    Path(client_id): Path<String>,
) -> Result<StatusCode, AuthorizationServerError> {
    clients.delete(caller.client_id(), &client_id, Utc::now())?;
    Ok(StatusCode::NO_CONTENT)
}
