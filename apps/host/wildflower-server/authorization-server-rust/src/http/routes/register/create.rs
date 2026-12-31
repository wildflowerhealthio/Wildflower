//! `POST /authorization/register`: register an OAuth client from its RFC 7591
//! metadata, and the client information response every registration route
//! answers with.

use axum::extract::rejection::JsonRejection;
use axum::http::StatusCode;
use axum::Json;
use chrono::Utc;
use serde::de::IntoDeserializer as _;
use serde::{Deserialize, Serialize};
use url::Url;
use utoipa::ToSchema;
use wildflowerhealthio_scopes::KnownScope;

use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::capabilities::{RegistrationOutcome, Scoped};
use crate::domain::client::registration::{mint_client_id, ClientRegistration};
use crate::domain::client::{AllowedGrantType, Client, ClientKind};
use crate::domain::client_redirect::{is_https_or_loopback, parse_redirect_uri};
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
    /// control or bidirectional formatting characters, and not `.` or `..`;
    /// the server mints one when it is absent.
    client_id: Option<String>,
    /// Where the client may send a browser back to: 1 to 20 absolute URLs
    /// without a fragment, each `https`, or `http` to `localhost`,
    /// `127.0.0.0/8` or `[::1]`, matched exactly at
    /// `/oauth/authorize`. Required even of a client that only uses the
    /// device flow.
    #[serde(default)]
    redirect_uris: Vec<String>,
    /// The `grant_type` values the client may use at `/oauth/token`;
    /// `authorization_code` alone when absent (§2). One of them must be
    /// `authorization_code` or the device code, which a client gets its first
    /// token with.
    grant_types: Option<Vec<String>>,
    /// The `response_type` values the client may use at `/oauth/authorize`:
    /// `code` for a client with the `authorization_code` grant, none for any
    /// other (§2.1). What the grant types imply when absent.
    response_types: Option<Vec<String>>,
    /// How the client authenticates at `/oauth/token`: `none`, the only
    /// method registered here. Absent is `client_secret_basic` (§2), and is
    /// refused like it.
    token_endpoint_auth_method: Option<String>,
    /// The name the consent card shows, at most 100 characters with no control
    /// or bidirectional formatting characters; the `client_id` when absent.
    client_name: Option<String>,
    /// The scopes the client may ask for without the Owner being warned,
    /// space-separated, at most 4096 characters; none when absent.
    /// `offline_access` needs the `refresh_token` grant type.
    scope: Option<String>,
    /// The HALO catalog entry the client is registered for, at most 255
    /// characters with no control characters.
    software_id: Option<String>,
    /// The page that starts the client's sign-in when opened with `iss` and
    /// `launch`, a SMART app's launch URL (OpenID Connect Dynamic Client
    /// Registration §2): an absolute URL without a fragment, `https`, or
    /// `http` to `localhost`, `127.0.0.0/8` or `[::1]`.
    initiate_login_uri: Option<String>,
    /// The client's logo: an absolute `https` URL.
    logo_uri: Option<String>,
}

impl TryFrom<ClientMetadata> for ClientRegistration {
    type Error = AuthorizationServerError;

    /// Read the metadata as a public client's registration, minting a
    /// `client_id` when it names none.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::InvalidRedirectUri`] for no redirect URI,
    /// more than 20, or one that isn't an absolute URL without a fragment,
    /// `https` or `http` to a loopback host;
    /// [`AuthorizationServerError::InvalidClientMetadata`] for an auth method
    /// other than `none`, a `client_id`, `software_id` or `client_name` that
    /// is blank, too long or holds a control character, a `client_id` or
    /// `client_name` with a bidirectional formatting character, a `client_id`
    /// that is a dot segment, an `initiate_login_uri` or `logo_uri` outside
    /// what its field says, a `scope` too long, a grant type `/oauth/token`
    /// doesn't take, or fields that contradict each other
    /// ([`ensure_consistent`]).
    fn try_from(metadata: ClientMetadata) -> Result<Self, Self::Error> {
        let ClientMetadata {
            client_id,
            redirect_uris,
            grant_types,
            response_types,
            token_endpoint_auth_method,
            client_name,
            scope,
            software_id,
            initiate_login_uri,
            logo_uri,
        } = metadata;
        if token_endpoint_auth_method.as_deref() != Some("none") {
            return Err(AuthorizationServerError::InvalidClientMetadata {
                description: "token_endpoint_auth_method must be none: this server registers \
                              public clients only",
            });
        }
        let client_id = match client_id {
            Some(client_id) if !is_registrable_client_id(&client_id) => {
                return Err(AuthorizationServerError::InvalidClientMetadata {
                    description: "client_id must be 1 to 255 characters with no control or \
                                  bidirectional formatting characters, and not blank, . or ..",
                })
            }
            Some(client_id) => client_id,
            None => mint_client_id(),
        };
        if client_name
            .as_deref()
            .is_some_and(|name| !is_displayable_name(name))
        {
            return Err(AuthorizationServerError::InvalidClientMetadata {
                description: "client_name must be 1 to 100 characters with no control or \
                              bidirectional formatting characters, and not blank",
            });
        }
        if software_id
            .as_deref()
            .is_some_and(|software_id| !is_presentable_text(software_id, MAX_SOFTWARE_ID_CHARS))
        {
            return Err(AuthorizationServerError::InvalidClientMetadata {
                description: "software_id must be 1 to 255 characters with no control \
                              characters, and not blank",
            });
        }
        if scope
            .as_deref()
            .is_some_and(|scope| scope.chars().count() > MAX_SCOPE_CHARS)
        {
            return Err(AuthorizationServerError::InvalidClientMetadata {
                description: "scope must be at most 4096 characters",
            });
        }
        let allowed_scopes: Vec<String> = scope
            .iter()
            .flat_map(|scope| scope.split_whitespace())
            .map(str::to_owned)
            .collect();
        let allowed_grant_types = grant_types_of(grant_types)?;
        ensure_consistent(
            &allowed_grant_types,
            response_types.as_deref(),
            &allowed_scopes,
        )?;
        Ok(ClientRegistration {
            client_id,
            name: client_name,
            redirect_uris: redirect_uris_of(&redirect_uris)?,
            allowed_scopes,
            allowed_grant_types,
            software_id,
            initiate_login_uri: initiate_login_uri
                .as_deref()
                .map(initiate_login_uri_of)
                .transpose()?,
            logo_uri: logo_uri.as_deref().map(logo_uri_of).transpose()?,
        })
    }
}

/// The most characters a presented `client_id` may hold.
const MAX_CLIENT_ID_CHARS: usize = 255;

/// The most characters a presented `client_name` may hold.
const MAX_CLIENT_NAME_CHARS: usize = 100;

/// The most characters a presented `software_id` may hold, as a `client_id`.
const MAX_SOFTWARE_ID_CHARS: usize = MAX_CLIENT_ID_CHARS;

/// The most characters a presented `scope` string may hold.
const MAX_SCOPE_CHARS: usize = 4096;

/// The most `redirect_uris` a registration may list.
const MAX_REDIRECT_URIS: usize = 20;

/// The Unicode bidirectional formatting characters: marks, embeddings,
/// overrides and isolates (U+200E, U+200F, U+202A–U+202E, U+2066–U+2069,
/// U+061C). In a name they can make it render as another.
const BIDIRECTIONAL_FORMATTING: [char; 12] = [
    '\u{061C}', '\u{200E}', '\u{200F}', '\u{202A}', '\u{202B}', '\u{202C}', '\u{202D}', '\u{202E}',
    '\u{2066}', '\u{2067}', '\u{2068}', '\u{2069}',
];

/// Whether `text` is fit to store and show: not blank, at most `max_chars`
/// characters, and no control characters.
fn is_presentable_text(text: &str, max_chars: usize) -> bool {
    !text.trim().is_empty()
        && text.chars().count() <= max_chars
        && !text.chars().any(char::is_control)
}

/// Whether `text` holds a bidirectional formatting character, which can make
/// it render as another text.
fn holds_bidirectional_formatting(text: &str) -> bool {
    text.chars().any(|c| BIDIRECTIONAL_FORMATTING.contains(&c))
}

/// Whether `name` is fit to show the Owner as an app's name: presentable
/// text of at most [`MAX_CLIENT_NAME_CHARS`] characters, with no
/// bidirectional formatting character.
fn is_displayable_name(name: &str) -> bool {
    is_presentable_text(name, MAX_CLIENT_NAME_CHARS) && !holds_bidirectional_formatting(name)
}

/// Whether a client can be registered under `client_id`: presentable text of
/// at most [`MAX_CLIENT_ID_CHARS`] characters, with no bidirectional
/// formatting character, since it names a client registered without a name.
/// `.` and `..` are refused because a URL parser resolves them away as dot
/// segments, percent-encoded or not, so no `registration_client_uri` could
/// reach the client.
fn is_registrable_client_id(client_id: &str) -> bool {
    is_presentable_text(client_id, MAX_CLIENT_ID_CHARS)
        && !holds_bidirectional_formatting(client_id)
        && !matches!(client_id, "." | "..")
}

/// The sent `redirect_uris`, each parsed by the rule `/oauth/authorize` holds a
/// presented one to ([`parse_redirect_uri`]), without a fragment (RFC 6749
/// §3.1.2), and `https` or `http` to a loopback host
/// ([`is_https_or_loopback`]).
fn redirect_uris_of(sent: &[String]) -> Result<Vec<Url>, AuthorizationServerError> {
    if sent.is_empty() || sent.len() > MAX_REDIRECT_URIS {
        return Err(AuthorizationServerError::InvalidRedirectUri {
            description: "redirect_uris must list 1 to 20 URLs",
        });
    }
    sent.iter()
        .map(|redirect_uri| {
            parse_redirect_uri(redirect_uri)
                .ok()
                .filter(|url| url.fragment().is_none() && is_https_or_loopback(url))
                .ok_or(AuthorizationServerError::InvalidRedirectUri {
                    description: "each redirect_uri must be an absolute https URL, or http \
                                  to localhost, 127.0.0.0/8 or [::1], without a fragment",
                })
        })
        .collect()
}

/// The sent `initiate_login_uri`, held to what a redirect URI is
/// ([`redirect_uris_of`]): a launcher sends the browser there with a launch
/// for the client.
fn initiate_login_uri_of(sent: &str) -> Result<Url, AuthorizationServerError> {
    Url::parse(sent)
        .ok()
        .filter(|url| url.fragment().is_none() && is_https_or_loopback(url))
        .ok_or(AuthorizationServerError::InvalidClientMetadata {
            description: "initiate_login_uri must be an absolute https URL, or http to \
                          localhost, 127.0.0.0/8 or [::1], without a fragment",
        })
}

/// The sent `logo_uri`, an absolute `https` URL: a launcher shows it as an
/// image on a page of its own.
fn logo_uri_of(sent: &str) -> Result<Url, AuthorizationServerError> {
    Url::parse(sent)
        .ok()
        .filter(|url| url.scheme() == "https")
        .ok_or(AuthorizationServerError::InvalidClientMetadata {
            description: "logo_uri must be an absolute https URL",
        })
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

/// Refuse metadata whose fields contradict each other, which would register a
/// client that can't work (RFC 7591 §2.1):
///
/// - no grant type gets a first token: neither `authorization_code` nor the
///   device code is among them;
/// - the `response_types` sent aren't what the grant types imply: `code` with
///   `authorization_code`, none without it;
/// - `offline_access` without the `refresh_token` grant type, which would earn
///   the client a refresh token `/oauth/token` then refuses.
fn ensure_consistent(
    grant_types: &[AllowedGrantType],
    sent_response_types: Option<&[String]>,
    scopes: &[String],
) -> Result<(), AuthorizationServerError> {
    if !grant_types.contains(&AllowedGrantType::AuthorizationCode)
        && !grant_types.contains(&AllowedGrantType::DeviceCode)
    {
        return Err(AuthorizationServerError::InvalidClientMetadata {
            description: "grant_types must hold authorization_code or \
                          urn:ietf:params:oauth:grant-type:device_code",
        });
    }
    if sent_response_types.is_some_and(|sent| sent != response_types_for(grant_types)) {
        return Err(AuthorizationServerError::InvalidClientMetadata {
            description: "response_types must be [\"code\"] with the authorization_code grant \
                          type, and empty without it",
        });
    }
    if scopes
        .iter()
        .any(|scope| scope == KnownScope::OfflineAccess.as_str())
        && !grant_types.contains(&AllowedGrantType::RefreshToken)
    {
        return Err(AuthorizationServerError::InvalidClientMetadata {
            description: "the offline_access scope needs the refresh_token grant type",
        });
    }
    Ok(())
}

/// The `response_types` a client with `grant_types` may use at
/// `/oauth/authorize` (RFC 7591 §2.1): `code` with `authorization_code`, none
/// without it.
fn response_types_for(grant_types: &[AllowedGrantType]) -> &'static [&'static str] {
    if grant_types.contains(&AllowedGrantType::AuthorizationCode) {
        &["code"]
    } else {
        &[]
    }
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
    /// The `response_type` values the client may use at `/oauth/authorize`:
    /// `code` with the `authorization_code` grant type, none without it.
    #[schema(value_type = Vec<String>)]
    response_types: &'static [&'static str],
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
    /// The page that starts the client's sign-in when opened with `iss` and
    /// `launch`; absent when no registration gave one.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(value_type = Option<String>)]
    initiate_login_uri: Option<Url>,
    /// The client's logo; absent when no registration gave one.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(value_type = Option<String>)]
    logo_uri: Option<Url>,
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
            response_types: response_types_for(&client.allowed_grant_types),
            grant_types: client.allowed_grant_types,
            client_name: client.name,
            software_id: client.software_id,
            initiate_login_uri: client.initiate_login_uri,
            logo_uri: client.logo_uri,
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
///   its blanks are filled, a `software_id`, `initiate_login_uri` or
///   `logo_uri` where it has none and the name where it is still the
///   `client_id`. `200`.
/// - A client holds it and the metadata steps outside its registration, or
///   names another `software_id`: `400 invalid_client_metadata`, and nothing
///   changes. A registration is never widened here.
/// - Another client holds the `software_id`: `400 invalid_client_metadata`,
///   and nothing changes. `$set-context` launches the one client registered
///   under a `software_id`.
/// - The client is server-defined: `403 ServerDefinedClient`.
/// - The client is one the host ensures, the Launcher's or the Authorization
///   app's: `403 HostEnsuredClient`, whether or not a row holds it.
/// - The body isn't the JSON object described: `400 invalid_client_metadata`.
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
        (status = 403, description = "The client is server-defined (this body), or one the host ensures (`HostEnsuredClient`, the same shape), or the caller's token lacks `wildflower/Client.c` (the shared insufficient-scope body)", body = ServerDefinedClientBody),
        (status = 500, description = "A store failed; logged, with no body"),
    ),
)]
pub(super) async fn handle_register_client(
    clients: Scoped<LiveClientsRegistrar>,
    registration_endpoint: RegistrationEndpoint,
    metadata: Result<Json<ClientMetadata>, JsonRejection>,
) -> Result<(StatusCode, Json<ClientInformationResponse>), AuthorizationServerError> {
    let Json(metadata) = metadata.map_err(|_| AuthorizationServerError::InvalidClientMetadata {
        description: "the body must be a JSON object of client metadata, each field of the \
                          type RFC 7591 gives it",
    })?;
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

#[cfg(test)]
mod tests {
    use super::*;

    /// A plain or accented name is displayable; a blank one, one too long,
    /// one with a control character and one with any bidirectional formatting
    /// character are not.
    #[test]
    fn a_displayable_name_has_no_control_or_bidirectional_formatting_character() {
        for displayable in ["Catalog App", "Médicaments", "عيادة", &"n".repeat(100)] {
            assert!(is_displayable_name(displayable), "{displayable:?}");
        }
        let too_long = "n".repeat(101);
        for refused in [" ", "Catalog\nApp", "Catalog\u{7}App", too_long.as_str()] {
            assert!(!is_displayable_name(refused), "{refused:?}");
        }
        for formatting in BIDIRECTIONAL_FORMATTING {
            let name = format!("Medi{formatting}cations");
            assert!(!is_displayable_name(&name), "{formatting:?}");
        }
    }
}
