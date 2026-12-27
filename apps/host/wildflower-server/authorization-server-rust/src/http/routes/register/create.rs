//! `POST /authorization/register`: register an OAuth client from its RFC 7591
//! metadata, and the client information response every registration route
//! answers with.

use axum::http::StatusCode;
use axum::Json;
use chrono::Utc;
use serde::de::IntoDeserializer as _;
use serde::{Deserialize, Serialize};
use url::Url;
use utoipa::ToSchema;

use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::capabilities::{RegistrationOutcome, Scoped};
use crate::domain::client::registration::{mint_client_id, ClientRegistration};
use crate::domain::client::{AllowedGrantType, Client, ClientKind};
use crate::domain::client_redirect::parse_redirect_uri;
use crate::http::errors::ServerDefinedClientBody;
use crate::http::extractors::RegistrationEndpoint;
use crate::http::wire_representations::OAuthError;
use crate::live_bindings::LiveClientsRegistrar;

/// RFC 7591 §2 client metadata, the body of `POST /authorization/register`.
/// Metadata this server doesn't use is ignored, as §2 asks. `client_id` is
/// this server's one addition to RFC 7591, where the server always chooses
/// the id: an app whose id is compiled in, as the HALO catalog lists it,
/// presents it and is registered under it.
#[derive(Debug, Deserialize, ToSchema)]
pub(crate) struct ClientMetadata {
    /// The id to register the client under, at most 255 characters with no
    /// control characters; the server mints one when it is absent.
    client_id: Option<String>,
    /// Where the client may send a browser back to: at least one absolute
    /// http or https URL without a fragment, matched exactly at
    /// `/oauth/authorize`. Required even of a client that only uses the
    /// device flow.
    #[serde(default)]
    redirect_uris: Vec<String>,
    /// The `grant_type` values the client may use at `/oauth/token`;
    /// `authorization_code` alone when absent (§2).
    grant_types: Option<Vec<String>>,
    /// How the client authenticates at `/oauth/token`: `none`, the only
    /// method registered here. Absent is `client_secret_basic` (§2), and is
    /// refused like it.
    token_endpoint_auth_method: Option<String>,
    /// The name the consent card shows, at most 100 characters with no
    /// control characters; the `client_id` when absent.
    client_name: Option<String>,
    /// The scopes the client may ask for without the Owner being warned,
    /// space-separated; none when absent.
    scope: Option<String>,
    /// The HALO catalog entry the client is registered for.
    software_id: Option<String>,
}

impl TryFrom<ClientMetadata> for ClientRegistration {
    type Error = AuthorizationServerError;

    /// Read the metadata as a public client's registration, minting a
    /// `client_id` when it names none.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::InvalidRedirectUri`] for no redirect URI,
    /// or one that isn't an absolute http or https URL without a fragment;
    /// [`AuthorizationServerError::InvalidClientMetadata`] for an auth method
    /// other than `none`, a `client_id` or `client_name` that is blank, too
    /// long or holds a control character, or a grant type `/oauth/token`
    /// doesn't take.
    fn try_from(metadata: ClientMetadata) -> Result<Self, Self::Error> {
        let ClientMetadata {
            client_id,
            redirect_uris,
            grant_types,
            token_endpoint_auth_method,
            client_name,
            scope,
            software_id,
        } = metadata;
        if token_endpoint_auth_method.as_deref() != Some("none") {
            return Err(AuthorizationServerError::InvalidClientMetadata {
                description: "token_endpoint_auth_method must be none: this server registers \
                              public clients only",
            });
        }
        let client_id = match client_id {
            Some(client_id) if !is_presentable_text(&client_id, MAX_CLIENT_ID_CHARS) => {
                return Err(AuthorizationServerError::InvalidClientMetadata {
                    description: "client_id must be 1 to 255 characters with no control \
                                  characters, and not blank",
                })
            }
            Some(client_id) => client_id,
            None => mint_client_id(),
        };
        if client_name
            .as_deref()
            .is_some_and(|name| !is_presentable_text(name, MAX_CLIENT_NAME_CHARS))
        {
            return Err(AuthorizationServerError::InvalidClientMetadata {
                description: "client_name must be 1 to 100 characters with no control \
                              characters, and not blank",
            });
        }
        Ok(ClientRegistration {
            client_id,
            name: client_name,
            redirect_uris: redirect_uris_of(&redirect_uris)?,
            allowed_scopes: scope
                .iter()
                .flat_map(|scope| scope.split_whitespace())
                .map(str::to_owned)
                .collect(),
            allowed_grant_types: grant_types_of(grant_types)?,
            software_id,
        })
    }
}

/// The most characters a presented `client_id` may hold.
const MAX_CLIENT_ID_CHARS: usize = 255;

/// The most characters a presented `client_name` may hold.
const MAX_CLIENT_NAME_CHARS: usize = 100;

/// Whether `text` is fit to store and show: not blank, at most `max_chars`
/// characters, and no control characters.
fn is_presentable_text(text: &str, max_chars: usize) -> bool {
    !text.trim().is_empty()
        && text.chars().count() <= max_chars
        && !text.chars().any(char::is_control)
}

/// The sent `redirect_uris`, each parsed by the rule `/oauth/authorize` holds a
/// presented one to ([`parse_redirect_uri`]), and without a fragment (RFC
/// 6749 §3.1.2).
fn redirect_uris_of(sent: &[String]) -> Result<Vec<Url>, AuthorizationServerError> {
    if sent.is_empty() {
        return Err(AuthorizationServerError::InvalidRedirectUri {
            description: "redirect_uris must list at least one URL",
        });
    }
    sent.iter()
        .map(|redirect_uri| {
            parse_redirect_uri(redirect_uri)
                .ok()
                .filter(|url| url.fragment().is_none())
                .ok_or(AuthorizationServerError::InvalidRedirectUri {
                    description: "each redirect_uri must be an absolute http or https URL \
                                  without a fragment",
                })
        })
        .collect()
}

/// The sent `grant_types`, each read by its wire name, or
/// `authorization_code` alone when none were sent.
fn grant_types_of(
    sent: Option<Vec<String>>,
) -> Result<Vec<AllowedGrantType>, AuthorizationServerError> {
    let Some(sent) = sent else {
        return Ok(vec![AllowedGrantType::AuthorizationCode]);
    };
    sent.iter()
        .map(|grant_type| {
            AllowedGrantType::deserialize(grant_type.as_str().into_deserializer()).map_err(
                |_: serde::de::value::Error| AuthorizationServerError::InvalidClientMetadata {
                    description: "grant_types holds a grant type /oauth/token does not take",
                },
            )
        })
        .collect()
}

/// RFC 7591 §3.2.1 client information response, with RFC 7592 §3's
/// `registration_client_uri`: the client as stored. It carries no
/// `client_secret`, since only public clients are registered here, and no
/// `registration_access_token`, since the Owner's bearer stands in for it.
#[derive(Debug, Serialize, ToSchema)]
pub(crate) struct ClientInformationResponse {
    /// The client's id: the one presented, or the one minted for it.
    client_id: String,
    /// When the client was registered, in seconds since the Unix epoch.
    client_id_issued_at: i64,
    /// Where the client may send a browser back to.
    #[schema(value_type = Vec<String>)]
    redirect_uris: Vec<Url>,
    /// The `grant_type` values the client may use at `/oauth/token`.
    #[schema(value_type = Vec<String>)]
    grant_types: Vec<AllowedGrantType>,
    /// `none` for a public client, `client_secret_basic` for a confidential
    /// one.
    token_endpoint_auth_method: &'static str,
    /// The name the consent card shows.
    client_name: String,
    /// The scopes the client may ask for without the Owner being warned,
    /// space-separated.
    scope: String,
    /// The HALO catalog entry the client was registered for; absent when it
    /// was registered any other way.
    #[serde(skip_serializing_if = "Option::is_none")]
    software_id: Option<String>,
    /// The client's configuration endpoint, where it is read and deleted.
    registration_client_uri: String,
}

impl ClientInformationResponse {
    /// `client` as the registration routes answer with it, its configuration
    /// endpoint under `registration_endpoint`.
    pub(super) fn new(registration_endpoint: &RegistrationEndpoint, client: Client) -> Self {
        ClientInformationResponse {
            registration_client_uri: registration_endpoint
                .registration_client_uri(&client.client_id),
            client_id_issued_at: client.registered_at.timestamp(),
            token_endpoint_auth_method: match client.kind {
                ClientKind::Public => "none",
                ClientKind::Confidential => "client_secret_basic",
            },
            scope: client.allowed_scopes.join(" "),
            client_id: client.client_id,
            redirect_uris: client.redirect_uris,
            grant_types: client.allowed_grant_types,
            client_name: client.name,
            software_id: client.software_id,
        }
    }
}

/// `POST /authorization/register` — register a public client from its RFC
/// 7591 metadata and answer with it as stored.
///
/// - No client holds the `client_id`: one is created, trusted on first use,
///   so a later request outside its registration still reaches the Owner
///   with a warning. `201`.
/// - A client holds it and the metadata is within its registration: only
///   its blanks are filled, a `software_id` where it has none and the name
///   where it is still the `client_id`. `200`.
/// - A client holds it and the metadata steps outside its registration, or
///   names another `software_id`: `400 invalid_client_metadata`, and nothing
///   changes. A registration is never widened here.
/// - The client is server-defined: `403 ServerDefinedClient`.
///
/// Acquired through [`LiveClientsRegistrar`] (scope `wildflower/Client.c`).
#[utoipa::path(
    post,
    tag = "Access management",
    path = "/register",
    request_body = ClientMetadata,
    responses(
        (status = 201, description = "The client, created", body = ClientInformationResponse),
        (status = 200, description = "The client was already registered; it as stored, its blanks filled", body = ClientInformationResponse),
        (status = 400, description = "RFC 7591 `invalid_redirect_uri` or `invalid_client_metadata`; nothing was written", body = OAuthError),
        (status = 403, description = "The client is server-defined (this body), or the caller's token lacks `wildflower/Client.c` (the shared insufficient-scope body)", body = ServerDefinedClientBody),
        (status = 500, description = "A store failed; logged, with no body"),
    ),
)]
pub(super) async fn handle_register_client(
    clients: Scoped<LiveClientsRegistrar>,
    registration_endpoint: RegistrationEndpoint,
    Json(metadata): Json<ClientMetadata>,
) -> Result<(StatusCode, Json<ClientInformationResponse>), AuthorizationServerError> {
    let registration = ClientRegistration::try_from(metadata)?;
    let (status, client) = match clients.register(registration, Utc::now())? {
        RegistrationOutcome::Created(client) => (StatusCode::CREATED, client),
        RegistrationOutcome::AlreadyRegistered(client) => (StatusCode::OK, client),
    };
    Ok((
        status,
        Json(ClientInformationResponse::new(
            &registration_endpoint,
            client,
        )),
    ))
}
