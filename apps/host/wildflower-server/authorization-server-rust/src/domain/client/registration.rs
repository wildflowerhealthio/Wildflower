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
