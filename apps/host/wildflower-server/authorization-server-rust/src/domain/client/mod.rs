//! A registered OAuth client: [`Client`], the `clients` row, and the
//! allowlist checks `/authorize`, `/device_authorization` and the consent
//! read make against it.

mod kind;
pub(crate) mod presented_change;
mod refresh_policy;
pub(crate) mod registration;
mod registration_source;

use chrono::{DateTime, Utc};
use diesel::prelude::{Insertable, Queryable, Selectable};
use url::Url;

use crate::db::clients::{clients, JsonAllowedGrantTypes, JsonUrls, OptionalUrl};
use crate::db::shared::JsonStrings;

pub use kind::{AllowedGrantType, ClientKind};
pub use refresh_policy::{refresh_limit_from_seconds, RefreshPolicy};
pub use registration_source::RegistrationSource;

/// A registered OAuth client — the identity and policy bundle that `/authorize`
/// and `/token` look up by `client_id`. Diesel-mapped 1:1 to the `clients`
/// table; the JSON list columns convert through the column newtypes in
/// `crate::db::clients` and `crate::db::shared` at the bind/read boundary.
#[derive(Debug, Clone, PartialEq, Eq, Queryable, Selectable, Insertable)]
#[diesel(table_name = clients)]
#[diesel(check_for_backend(diesel::sqlite::Sqlite))]
pub struct Client {
    /// Primary key — the app's public name for itself, sent on every request.
    pub client_id: String,
    /// Human-readable label: what the consent card calls the app.
    pub name: String,
    /// Whether the client can keep a secret (`Confidential`) or not (`Public`).
    pub kind: ClientKind,
    /// Allowlist of absolute redirect URIs; `/authorize` requires an exact
    /// match against this set.
    #[diesel(serialize_as = JsonUrls, deserialize_as = JsonUrls)]
    pub redirect_uris: Vec<Url>,
    /// Scopes the client is permitted to request, matched by coverage: a
    /// broad scope admits the narrower ones it covers. A request outside them
    /// is refused for a server-defined registration, and goes to the Owner as
    /// a registration change for one trusted on first use.
    #[diesel(serialize_as = JsonStrings, deserialize_as = JsonStrings)]
    pub allowed_scopes: Vec<String>,
    /// Grant types the client may use at `/token`; a grant outside this set is
    /// rejected with `unauthorized_client` (RFC 6749 §5.2).
    #[diesel(serialize_as = JsonAllowedGrantTypes, deserialize_as = JsonAllowedGrantTypes)]
    pub allowed_grant_types: Vec<AllowedGrantType>,
    /// argon2id PHC string of the client secret for `Confidential` clients;
    /// `None` for `Public`.
    pub secret_hash: Option<String>,
    /// When the client was registered.
    pub registered_at: DateTime<Utc>,
    /// Set when the Owner disabled the client: a disabled app gets nothing at
    /// `/authorize` or `/token`. `None` while it is enabled.
    pub disabled_at: Option<DateTime<Utc>>,
    /// Who defines the registration: the server, which seeds it and holds
    /// requests to it, or the Owner's approvals, which create and widen it.
    pub registration_source: RegistrationSource,
    /// The HALO catalog entry the client was registered for at the
    /// registration endpoint (RFC 7591 `software_id`); `None` when no
    /// registration there named one.
    pub software_id: Option<String>,
    /// The page that starts the client's sign-in when a launcher opens it with
    /// `iss` and `launch` (OpenID Connect's `initiate_login_uri`; a SMART
    /// app's launch URL), as its registration gave it; `None` when it gave
    /// none, and the client can't be launched from here.
    #[diesel(serialize_as = OptionalUrl, deserialize_as = OptionalUrl)]
    pub initiate_login_uri: Option<Url>,
    /// The client's logo (RFC 7591 `logo_uri`), as its registration gave it.
    #[diesel(serialize_as = OptionalUrl, deserialize_as = OptionalUrl)]
    pub logo_uri: Option<Url>,
    /// How long the client's refresh-token families last. Set when the client
    /// is registered and changed only by the Owner, so neither boot-time
    /// seeding nor an approval that widens the registration rewrites it.
    #[diesel(embed)]
    pub refresh_policy: RefreshPolicy,
}

impl Client {
    /// Whether the registration is fixed: a request is held to it as it
    /// stands, and approving one never widens it. True for a registration the
    /// server defines.
    #[must_use]
    pub fn is_registration_fixed(&self) -> bool {
        self.registration_source == RegistrationSource::ServerDefined
    }

    /// Whether every requested scope is inside this client's `allowed_scopes`.
    /// Coverage-aware ([`wildflowerhealthio_scopes::allowed_scope_covers`]), not exact
    /// membership: a client allowed a broad scope (`patient/*.rs`) also admits
    /// a narrower request it covers (`patient/Observation.r`). Read at
    /// `/device_authorization`.
    #[must_use]
    pub fn allows_scopes(&self, requested: &[String]) -> bool {
        requested
            .iter()
            .all(|requested_scope| self.allows_scope(requested_scope))
    }

    /// Whether `redirect_uri` exactly equals an entry on this client's
    /// `redirect_uris` allowlist, with no prefix or pattern matching. This is the one allowlist verdict: both
    /// `/authorize` and the consent read path call it, so a prompt can never
    /// disagree with the endpoint that parked it.
    #[must_use]
    pub fn allows_redirect_uri(&self, redirect_uri: &Url) -> bool {
        self.redirect_uris.contains(redirect_uri)
    }

    /// Whether some entry of this client's `allowed_scopes` covers
    /// `requested_scope`.
    fn allows_scope(&self, requested_scope: &str) -> bool {
        self.allowed_scopes.iter().any(|allowed| {
            wildflowerhealthio_scopes::allowed_scope_covers(allowed, requested_scope)
        })
    }
}

#[cfg(test)]
mod allows_scopes_tests {
    use crate::domain::test_fake::{client, owned_scopes};

    /// Coverage, not spelling: a broad allowlist admits a narrower request it
    /// covers; a permission or context outside it is refused; an empty request
    /// is trivially allowed.
    #[test]
    fn allows_scopes_is_coverage_aware() {
        let client = client("app", &["patient/*.rs", "openid"]);
        assert!(client.allows_scopes(&owned_scopes(&["patient/Observation.r", "openid"])));
        assert!(client.allows_scopes(&[]));
        assert!(!client.allows_scopes(&owned_scopes(&["patient/Observation.c"])));
        assert!(!client.allows_scopes(&owned_scopes(&["system/*.r"])));
    }
}
