//! A client registration presented at the registration endpoint (RFC 7591):
//! [`ClientRegistration`], and the client row it creates or fills in.

use chrono::{DateTime, Utc};
use url::Url;
use uuid::Uuid;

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
        }
    }

    /// Whether `client` is already registered as this registration presents
    /// it: a public client with the same redirect URIs, scopes and grant
    /// types, each compared as a set. Its name and `software_id` don't count.
    pub(crate) fn is_registered_as(&self, client: &Client) -> bool {
        client.kind == ClientKind::Public
            && same_members(&self.redirect_uris, &client.redirect_uris)
            && same_members(&self.allowed_scopes, &client.allowed_scopes)
            && same_members(&self.allowed_grant_types, &client.allowed_grant_types)
    }

    /// `client` with this registration's name and `software_id` filled in
    /// where it presents them; everything else as stored.
    pub(crate) fn fill_in(self, client: Client) -> Client {
        Client {
            name: self.name.unwrap_or(client.name),
            software_id: self.software_id.or(client.software_id),
            ..client
        }
    }
}

/// A fresh `client_id` for a registration that presents none: 32 hex
/// characters, the shape of the ids the migrations seed.
pub(crate) fn mint_client_id() -> String {
    Uuid::new_v4().simple().to_string()
}

/// Whether `left` and `right` hold the same values, whatever their order or
/// repeats.
fn same_members<T: PartialEq>(left: &[T], right: &[T]) -> bool {
    left.iter().all(|value| right.contains(value)) && right.iter().all(|value| left.contains(value))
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
            }
        );
    }

    /// The same redirects, scopes and grant types in any order and with
    /// repeats are the same registration; one more or one fewer of any, or a
    /// confidential client, is not. The name and `software_id` don't count.
    #[test]
    fn a_registration_is_compared_as_sets_of_redirects_scopes_and_grant_types() {
        let stored = client("app", &["openid", "patient/*.rs"]);
        let mut reordered = registration_of(&["patient/*.rs", "openid", "openid"]);
        reordered.allowed_grant_types.reverse();
        reordered.name = Some("Another name".to_owned());
        assert!(reordered.is_registered_as(&stored));

        let other_redirect = ClientRegistration {
            redirect_uris: vec![Url::parse("https://example.com/other").expect("a redirect")],
            ..registration_of(&["openid", "patient/*.rs"])
        };
        let fewer_grant_types = ClientRegistration {
            allowed_grant_types: vec![AllowedGrantType::AuthorizationCode],
            ..registration_of(&["openid", "patient/*.rs"])
        };
        for differing in [
            registration_of(&["openid"]),
            registration_of(&["openid", "patient/*.rs", "launch"]),
            registration_of(&["openid", "patient/*.cruds"]),
            other_redirect,
            fewer_grant_types,
        ] {
            assert!(!differing.is_registered_as(&stored), "{differing:?}");
        }
        let confidential = Client {
            kind: ClientKind::Confidential,
            ..stored
        };
        assert!(!registration_of(&["openid", "patient/*.rs"]).is_registered_as(&confidential));
    }

    /// Filling in takes the name and `software_id` the registration presents,
    /// keeps the stored ones it doesn't, and leaves every other field alone.
    #[test]
    fn filling_in_takes_only_a_presented_name_and_software_id() {
        let stored = Client {
            software_id: Some("stored-entry".to_owned()),
            ..client("app", &["openid"])
        };

        assert_eq!(
            registration_of(&["launch"]).fill_in(stored.clone()),
            Client {
                name: "App".to_owned(),
                software_id: Some("catalog-entry".to_owned()),
                ..stored.clone()
            }
        );
        let presenting_neither = ClientRegistration {
            name: None,
            software_id: None,
            ..registration_of(&["launch"])
        };
        assert_eq!(presenting_neither.fill_in(stored.clone()), stored);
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
