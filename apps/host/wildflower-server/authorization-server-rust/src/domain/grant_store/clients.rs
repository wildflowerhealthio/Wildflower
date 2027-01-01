//! [`ClientsTx`] — the `clients` table: the registered OAuth clients.

use chrono::{DateTime, Utc};

use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::client::{Client, RefreshPolicy};

/// The registered OAuth clients. Every method is one primitive on the caller's
/// [`GrantStore`](super::GrantStore) scope: a single statement, or a few
/// that land together within that scope.
pub trait ClientsTx {
    /// Look up a registered client by its `client_id`, or `None` when no client
    /// has this id.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the read fails or a returned row
    /// cannot be mapped to a [`Client`].
    fn client_by_id(&mut self, client_id: &str)
        -> Result<Option<Client>, AuthorizationServerError>;

    /// The `client_id` of every client registered with `software_id`,
    /// ordered by `client_id`. Registration and the store keep a
    /// `software_id` to one client, so there is at most one; a caller that
    /// needs exactly one still checks.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the read fails.
    fn client_ids_with_software_id(
        &mut self,
        software_id: &str,
    ) -> Result<Vec<String>, AuthorizationServerError>;

    /// Whether `client_id`'s client is disabled. A client with no row is not:
    /// one trusted on first use has none until the Owner approves it.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the read fails.
    fn is_client_disabled(&mut self, client_id: &str) -> Result<bool, AuthorizationServerError>;

    /// Insert a client, or update its registration fields if one with the
    /// same `client_id` already exists (`ON CONFLICT … DO UPDATE`), preserving
    /// `registered_at`, `disabled_at`, `software_id`, the launch address, the
    /// logo, and the refresh policy, which only [`set_client_refresh_policy`](Self::set_client_refresh_policy)
    /// changes. Used by the seeding every boot runs, so a seeded client's
    /// registration always matches the code, and by the grant recorder to
    /// create or widen a registration trusted on first use.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the upsert fails.
    fn upsert_client(&mut self, client: &Client) -> Result<(), AuthorizationServerError>;

    /// Insert a client no row holds yet: a registration at the registration
    /// endpoint.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the insert fails, a row
    /// with this `client_id` included.
    fn insert_client(&mut self, client: &Client) -> Result<(), AuthorizationServerError>;

    /// Replace what the row of `client`'s id says of the app with what
    /// `client` says: its name, `software_id`, launch address and logo,
    /// touching no other column. Returns whether there was such a row.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the update fails.
    fn set_client_description(&mut self, client: &Client)
        -> Result<bool, AuthorizationServerError>;

    /// Delete a client's row. Returns whether one existed. Ending what the
    /// client holds (its grants, its refresh-token families) is the caller's
    /// part.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the delete fails.
    fn delete_client(&mut self, client_id: &str) -> Result<bool, AuthorizationServerError>;

    /// Every registered client, ordered by `client_id` — the Owner's "Trusted
    /// apps" list. Disabled clients are included (their `disabled_at` is set).
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the read fails or any returned row
    /// cannot be mapped to a [`Client`].
    fn list_clients(&mut self) -> Result<Vec<Client>, AuthorizationServerError>;

    /// Set (`Some`) or clear (`None`) a client's `disabled_at`, touching no other
    /// column. Returns whether a row with this `client_id` existed. A disabled
    /// client is refused at `/oauth/authorize` and `/oauth/token`; clearing the
    /// stamp re-enables it with its registration intact.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the update fails.
    fn set_client_disabled(
        &mut self,
        client_id: &str,
        disabled_at: Option<DateTime<Utc>>,
    ) -> Result<bool, AuthorizationServerError>;

    /// Replace a client's refresh policy, touching no other column. Returns
    /// whether a row with this `client_id` existed. Its families pick the new
    /// policy up on their next refresh.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the update fails.
    fn set_client_refresh_policy(
        &mut self,
        client_id: &str,
        refresh_policy: &RefreshPolicy,
    ) -> Result<bool, AuthorizationServerError>;
}
