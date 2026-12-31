//! A client registration presented at the registration endpoint (RFC 7591):
//! [`ClientRegistration`], and the client row it creates or fills the blanks
//! of.

use chrono::{DateTime, Utc};
use url::Url;
use uuid::Uuid;

use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::client::{
    AllowedGrantType, Client, ClientKind, RefreshPolicy, RegistrationSource,
};

/// A registration presented at `POST /authorization/register`, read off the
/// wire: a public client, the only kind the endpoint registers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ClientRegistration {
    /// The id presented, or the one minted for a request that named none.
    pub(crate) client_id: String,
    /// The presented `client_name`, if any.
    pub(crate) name: Option<String>,
    /// The presented `redirect_uris`.
    pub(crate) redirect_uris: Vec<Url>,
    /// The presented `scope`, split on whitespace.
    pub(crate) allowed_scopes: Vec<String>,
    /// The presented `grant_types`.
    pub(crate) allowed_grant_types: Vec<AllowedGrantType>,
    /// The presented `software_id`, if any.
    pub(crate) software_id: Option<String>,
    /// The presented `initiate_login_uri`, if any.
    pub(crate) initiate_login_uri: Option<Url>,
    /// The presented `logo_uri`, if any.
    pub(crate) logo_uri: Option<Url>,
}

impl ClientRegistration {
    /// The client this registration creates when no row holds its id: public
    /// and trusted on first use, with the refresh policy a first approval for
    /// the same scopes gives, and named after its id when it presents no name.
    pub(crate) fn into_new_client(self, registered_at: DateTime<Utc>) -> Client {
        let ClientRegistration {
            client_id,
            name,
            redirect_uris,
            allowed_scopes,
            allowed_grant_types,
            software_id,
            initiate_login_uri,
            logo_uri,
        } = self;
        Client {
            name: name.unwrap_or_else(|| client_id.clone()),
            client_id,
            kind: ClientKind::Public,
            redirect_uris,
            refresh_policy: RefreshPolicy::trusted_on_first_use(&allowed_scopes),
            allowed_scopes,
            allowed_grant_types,
            secret_hash: None,
            registered_at,
            disabled_at: None,
            registration_source: RegistrationSource::TrustedOnFirstUse,
            software_id,
            initiate_login_uri,
            logo_uri,
        }
    }

    /// Whether this registration is within `client`'s: a public client whose
    /// redirect URIs include every presented one, whose allowed scopes cover
    /// every presented scope ([`Client::allows_scopes`]), and whose grant
    /// types include every presented one. The name, `software_id`, launch
    /// address and logo don't count.
    pub(crate) fn is_within(&self, client: &Client) -> bool {
        client.kind == ClientKind::Public
            && self
                .redirect_uris
                .iter()
                .all(|redirect_uri| client.allows_redirect_uri(redirect_uri))
            && client.allows_scopes(&self.allowed_scopes)
            && self
                .allowed_grant_types
                .iter()
                .all(|grant_type| client.allowed_grant_types.contains(grant_type))
    }

    /// `client` with the blanks this registration may fill filled in, and
    /// everything else as stored: the presented `software_id`,
    /// `initiate_login_uri` and `logo_uri` where `client` has none, and the
    /// presented name where `client`'s is still its `client_id`, the name
    /// trust on first use gives.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::InvalidClientMetadata`] when the presented
    /// `software_id` differs from one `client` already has.
    pub(crate) fn fill_blanks_of(self, client: Client) -> Result<Client, AuthorizationServerError> {
        let software_id = match (self.software_id, client.software_id) {
            (Some(presented), Some(stored)) if presented != stored => {
                return Err(AuthorizationServerError::InvalidClientMetadata {
                    description: "software_id differs from the one registered for this client_id",
                })
            }
            (presented, stored) => stored.or(presented),
        };
        let name = match self.name {
            Some(presented) if client.name == client.client_id => presented,
            _ => client.name,
        };
        Ok(Client {
            name,
            software_id,
            initiate_login_uri: client.initiate_login_uri.or(self.initiate_login_uri),
            logo_uri: client.logo_uri.or(self.logo_uri),
            ..client
        })
    }
}

/// A fresh `client_id` for a registration that presents none: 32 hex
/// characters, the shape of the ids the migrations seed.
pub(crate) fn mint_client_id() -> String {
    Uuid::new_v4().simple().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::test_fake::client;

    /// A registration of `app` matching the shared client fixture: its
    /// redirect, the given scopes, and every grant type.
    fn registration_of(scopes: &[&str]) -> ClientRegistration {
        ClientRegistration {
            client_id: "app".to_owned(),
            name: Some("App".to_owned()),
            redirect_uris: vec![Url::parse("https://example.com/cb").expect("a redirect")],
            allowed_scopes: scopes.iter().map(|scope| (*scope).to_owned()).collect(),
            allowed_grant_types: AllowedGrantType::ALL.to_vec(),
            software_id: Some("catalog-entry".to_owned()),
            initiate_login_uri: Some(Url::parse("https://example.com/launch").expect("a URL")),
            logo_uri: Some(Url::parse("https://example.com/logo.png").expect("a URL")),
        }
    }

    /// A new client is public, trusted on first use, registered at the given
    /// time with the first-use policy for its scopes, and named after its id
    /// when the registration presents no name.
    #[test]
    fn a_new_client_is_public_and_trusted_on_first_use() {
        let registered_at = DateTime::from_timestamp(1_000, 0).expect("in range");
        let registration = ClientRegistration {
            name: None,
            ..registration_of(&["openid", "wildflower/Grant.r"])
        };

        assert_eq!(
            registration.clone().into_new_client(registered_at),
            Client {
                client_id: "app".to_owned(),
                name: "app".to_owned(),
                kind: ClientKind::Public,
                redirect_uris: registration.redirect_uris.clone(),
                refresh_policy: RefreshPolicy::trusted_on_first_use(&registration.allowed_scopes),
                allowed_scopes: registration.allowed_scopes,
                allowed_grant_types: AllowedGrantType::ALL.to_vec(),
                secret_hash: None,
                registered_at,
                disabled_at: None,
                registration_source: RegistrationSource::TrustedOnFirstUse,
                software_id: Some("catalog-entry".to_owned()),
                initiate_login_uri: registration.initiate_login_uri,
                logo_uri: registration.logo_uri,
            }
        );
    }

    /// A registration inside the stored one, in any order and with
    /// repeats, scopes covered by a broader stored one included, is within
    /// it; one more redirect, an uncovered scope or a grant type the client
    /// lacks is not, and nothing is within a confidential client.
    #[test]
    fn a_registration_is_within_a_client_when_the_client_covers_it() {
        let stored = client("app", &["openid", "patient/*.rs"]);
        for within in [
            registration_of(&["patient/*.rs", "openid", "openid"]),
            registration_of(&["openid"]),
            registration_of(&["patient/Observation.rs"]),
            ClientRegistration {
                allowed_grant_types: vec![AllowedGrantType::AuthorizationCode],
                ..registration_of(&["openid"])
            },
        ] {
            assert!(within.is_within(&stored), "{within:?}");
        }

        let mut more_redirects = registration_of(&["openid"]);
        more_redirects
            .redirect_uris
            .push(Url::parse("https://example.com/other").expect("a redirect"));
        let narrower_client = Client {
            allowed_grant_types: vec![AllowedGrantType::AuthorizationCode],
            ..stored.clone()
        };
        for outside in [
            more_redirects,
            registration_of(&["openid", "launch"]),
            registration_of(&["patient/*.cruds"]),
        ] {
            assert!(!outside.is_within(&stored), "{outside:?}");
        }
        assert!(!registration_of(&["openid"]).is_within(&narrower_client));
        let confidential = Client {
            kind: ClientKind::Confidential,
            ..stored
        };
        assert!(!registration_of(&["openid"]).is_within(&confidential));
    }

    /// A presented name replaces only a placeholder name (the `client_id`)
    /// and a presented `software_id`, launch address or logo fills only an empty
    /// one; the same `software_id` again is accepted, another one is refused.
    #[test]
    fn only_blanks_are_filled() {
        let named = client("app", &["openid"]);
        assert_eq!(
            registration_of(&["openid"]).fill_blanks_of(named.clone()),
            Ok(Client {
                software_id: Some("catalog-entry".to_owned()),
                initiate_login_uri: registration_of(&["openid"]).initiate_login_uri,
                logo_uri: registration_of(&["openid"]).logo_uri,
                ..named.clone()
            }),
            "a real name stands; an empty software_id, launch address and logo are filled"
        );

        let placeholder_named = Client {
            name: "app".to_owned(),
            software_id: Some("catalog-entry".to_owned()),
            initiate_login_uri: Some(Url::parse("https://example.com/first").expect("a URL")),
            logo_uri: Some(Url::parse("https://example.com/first.png").expect("a URL")),
            ..named.clone()
        };
        assert_eq!(
            registration_of(&["openid"]).fill_blanks_of(placeholder_named.clone()),
            Ok(Client {
                name: "App".to_owned(),
                ..placeholder_named.clone()
            }),
            "the placeholder name is replaced; what the client already says stands"
        );

        let presenting_neither = ClientRegistration {
            name: None,
            software_id: None,
            ..registration_of(&["openid"])
        };
        assert_eq!(
            presenting_neither.fill_blanks_of(placeholder_named.clone()),
            Ok(placeholder_named.clone())
        );

        let other_entry = ClientRegistration {
            software_id: Some("another-entry".to_owned()),
            ..registration_of(&["openid"])
        };
        assert!(matches!(
            other_entry.fill_blanks_of(placeholder_named),
            Err(AuthorizationServerError::InvalidClientMetadata { .. })
        ));
    }

    /// A minted id is 32 lowercase hex characters, and two mints differ.
    #[test]
    fn a_minted_client_id_is_32_hex_characters() {
        let minted = mint_client_id();
        assert_eq!(minted.len(), 32);
        assert!(minted
            .chars()
            .all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c)));
        assert_ne!(minted, mint_client_id());
    }
}
