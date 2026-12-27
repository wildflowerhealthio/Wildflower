//! `GET /authorization/register/{clientId}`: read a client's registration at
//! its RFC 7592 client configuration endpoint.

use axum::extract::Path;
use axum::Json;

use super::create::ClientInformationResponse;
use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::capabilities::Scoped;
use crate::http::errors::ClientNotFoundBody;
use crate::http::extractors::RegistrationEndpoint;
use crate::live_bindings::LiveClientsReader;

/// `GET /authorization/register/{clientId}` — the client as stored, in the
/// shape registering it answers with, or `404` when no client has the id. A
/// server-defined client can be read like any other. Through
/// `Scoped<LiveClientsReader>` (`wildflower/Client.r`).
#[utoipa::path(
    get,
    tag = "Access management",
    path = "/register/{clientId}",
    params(("clientId" = String, Path, description = "The client's `client_id`, percent-encoded")),
    responses(
        (status = 200, description = "The client as stored", body = ClientInformationResponse),
        (status = 404, description = "No client with that id", body = ClientNotFoundBody),
        (status = 500, description = "A store failed; logged, with no body"),
    ),
)]
pub(super) async fn handle_get_client_registration(
    clients: Scoped<LiveClientsReader>,
    registration_endpoint: RegistrationEndpoint,
    Path(client_id): Path<String>,
) -> Result<Json<ClientInformationResponse>, AuthorizationServerError> {
    let client = clients.get(&client_id)?;
    Ok(Json(ClientInformationResponse::new(
        &registration_endpoint,
        client,
    )))
}
