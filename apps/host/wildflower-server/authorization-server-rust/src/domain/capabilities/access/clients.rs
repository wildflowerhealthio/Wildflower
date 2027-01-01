//! Client capabilities — the `wildflower/Client.*` capabilities behind
//! `/authorization/clients[/{clientId}]` and the registration endpoint,
//! `/authorization/register[/{clientId}]`: list every registered client or
//! read one, set one's `disabled_at` or its refresh policy, register one, and
//! delete one with everything it holds. What disabling does (and leaves
//! alone) and what a refresh policy limits are described under "Client" in
//! `slices/authorization/docs/Jargon Explanation.md`.

use std::sync::Arc;

use chrono::{DateTime, Utc};

use wildflowerhealthio_scopes::{Permission, Scope, WildflowerResource};

use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::client::registration::ClientRegistration;
use crate::domain::client::{Client, RefreshPolicy};
use crate::domain::essential_client::is_essential_client;
use crate::domain::grant_store::{
    AuthorizationCodesTx as _, AuthorizationRequestsTx as _, ClientsTx, GrantsTx as _,
    LaunchContextsTx as _, RefreshTokensTx as _,
};
use crate::domain::host_ensured_client::is_host_ensured_client;
use crate::domain::kept_client::KeptClient;
use crate::domain::GrantStore;
use crate::ports::{OwnerApproval, Revocation};

/// The scope gating [`ClientsReader`] — `wildflower/Client.r`. Shared by the
/// capability's `FixedScopeCapability` binding and
/// [`grantable_admin_scopes`](super::grantable_admin_scopes) so enforced and
/// grantable can't drift.
pub(crate) fn clients_reader_scopes() -> Vec<Scope> {
    vec![Scope::wildflower(
        WildflowerResource::Client,
        Permission::READ,
    )]
}

/// The scope gating [`ClientsUpdater`] — `wildflower/Client.u`: disabling,
/// re-enabling and changing the refresh policy edit the client row in place.
pub(crate) fn clients_updater_scopes() -> Vec<Scope> {
    vec![Scope::wildflower(
        WildflowerResource::Client,
        Permission::UPDATE,
    )]
}

/// The scope gating [`ClientsRegistrar`] — `wildflower/Client.c`: a
/// registration creates the client row.
pub(crate) fn clients_registrar_scopes() -> Vec<Scope> {
    vec![Scope::wildflower(
        WildflowerResource::Client,
        Permission::CREATE,
    )]
}

/// The scope gating [`ClientsDeleter`] — `wildflower/Client.d`.
pub(crate) fn clients_deleter_scopes() -> Vec<Scope> {
    vec![Scope::wildflower(
        WildflowerResource::Client,
        Permission::DELETE,
    )]
}

/// A registered client as the Owner's "Trusted apps" list shows it — the stored
/// row plus whether it is essential (see [`is_essential_client`]), which
/// can't be disabled, so the UI offers no switch for it, and why the server
/// keeps it, if it does (see [`KeptClient`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ClientView {
    /// The client's stored registration, disabled or not.
    pub(crate) client: Client,
    /// Whether the client is essential: the host app's own client, the
    /// browser-session client, or one the host ensures (the Launcher's, the
    /// Authorization app's), without which the Owner has no way in. An
    /// essential client can't be disabled.
    pub(crate) essential: bool,
    /// Why the server keeps the client, which the registration endpoint
    /// neither registers over nor deletes; `None` for one it does.
    pub(crate) kept: Option<KeptClient>,
}

impl From<Client> for ClientView {
    /// `client`, marked essential or not and kept or not.
    fn from(client: Client) -> Self {
        ClientView {
            essential: is_essential_client(&client.client_id),
            kept: KeptClient::of(&client),
            client,
        }
    }
}

/// Read access to registered clients — `GET /authorization/clients` and
/// `GET /authorization/register/{clientId}`.
pub(crate) struct ClientsReader<S: GrantStore> {
    /// The store the clients are read from.
    store: S,
}

impl<S: GrantStore> ClientsReader<S> {
    /// Build the reader over a store handle lifted from the state.
    pub(crate) fn new(store: S) -> Self {
        ClientsReader { store }
    }

    /// Every registered client, ordered by `client_id`, disabled ones included,
    /// each marked essential or not and kept or not.
    pub(crate) fn list(&self) -> Result<Vec<ClientView>, AuthorizationServerError> {
        Ok(self
            .store
            .read(|tx| tx.list_clients())?
            .into_iter()
            .map(ClientView::from)
            .collect())
    }

    /// The client `client_id`, disabled or not.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::ClientNotFound`] when no such client exists.
    pub(crate) fn get(&self, client_id: &str) -> Result<Client, AuthorizationServerError> {
        self.store
            .read(|tx| tx.client_by_id(client_id))?
            .ok_or_else(|| client_not_found(client_id))
    }
}

/// Edit a registered client — `PATCH /authorization/clients/{clientId}`:
/// disable or re-enable it by writing its `disabled_at`, or replace its
/// refresh policy. Idempotent: repeating a request leaves the row as the
/// first one left it (a repeated disable keeps the original `disabled_at`).
pub(crate) struct ClientsUpdater<S: GrantStore> {
    /// The store holding the client rows the updater edits.
    store: S,
}

impl<S: GrantStore> ClientsUpdater<S> {
    /// Build the updater over a store handle lifted from the state.
    pub(crate) fn new(store: S) -> Self {
        ClientsUpdater { store }
    }

    /// Set `client_id`'s `disabled_at` in one write scope and return the row as
    /// stored.
    ///
    /// - `Some(stamp)` disables the client, stamped `stamp`. The handler passes
    ///   the server's own now whatever time was sent, so a disable can't be
    ///   scheduled or backdated. A client that already carries a stamp keeps
    ///   it, so a repeated disable doesn't move the time, and a write that
    ///   would change nothing is skipped.
    /// - `None` re-enables the client. Its registration (redirects, scopes,
    ///   secret) is untouched by the round trip.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::ClientNotFound`] when no such client exists.
    /// Disabling an essential client is
    /// [`AuthorizationServerError::EssentialClient`] (see
    /// [`is_essential_client`]), refused before anything is read. Re-enabling
    /// one stays allowed, so an essential client disabled out of band (direct
    /// SQL) can still be recovered.
    pub(crate) fn set_disabled_at(
        &self,
        client_id: &str,
        stamp: Option<DateTime<Utc>>,
    ) -> Result<ClientView, AuthorizationServerError> {
        if is_essential_client(client_id) && stamp.is_some() {
            return Err(AuthorizationServerError::EssentialClient {
                client_id: client_id.to_owned(),
            });
        }
        let not_found = || client_not_found(client_id);
        // One write scope, so two concurrent disables serialise at the read
        // and the second sees (and keeps) the first one's stamp.
        let client = self.store.write(|tx| {
            let client = tx.client_by_id(client_id)?.ok_or_else(not_found)?;
            let disabled_at = stamp.map(|stamp| client.disabled_at.unwrap_or(stamp));
            if disabled_at == client.disabled_at {
                return Ok(client);
            }
            if tx.set_client_disabled(client_id, disabled_at)? {
                Ok(Client {
                    disabled_at,
                    ..client
                })
            } else {
                Err(not_found())
            }
        })?;
        Ok(client.into())
    }

    /// Replace `client_id`'s refresh policy in one write scope and return the
    /// row as stored. Its families pick the policy up on their next refresh:
    /// a tighter one refuses and ends a family that is past it, and a looser
    /// one moves a family's deadline out when it next rotates, but never
    /// revives a family that already ended, one a tighter policy refused
    /// included. An essential client's policy may be changed like any other.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::ClientNotFound`] when no such client exists.
    pub(crate) fn set_refresh_policy(
        &self,
        client_id: &str,
        refresh_policy: RefreshPolicy,
    ) -> Result<ClientView, AuthorizationServerError> {
        let not_found = || client_not_found(client_id);
        let client = self.store.write(|tx| {
            if !tx.set_client_refresh_policy(client_id, &refresh_policy)? {
                return Err(not_found());
            }
            tx.client_by_id(client_id)?.ok_or_else(not_found)
        })?;
        Ok(client.into())
    }
}

/// What registering did: created the client, or found it already registered
/// with the registration presented within its own.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum RegistrationOutcome {
    /// No row held the `client_id`; this is the client created.
    Created(Client),
    /// A row held it; this is the client as stored, its blanks filled.
    AlreadyRegistered(Client),
}

/// Register a client — `POST /authorization/register` (RFC 7591).
pub(crate) struct ClientsRegistrar<S: GrantStore> {
    /// The store holding the client rows the registrar creates and fills in.
    store: S,
}

impl<S: GrantStore> ClientsRegistrar<S> {
    /// Build the registrar over a store handle lifted from the state.
    pub(crate) fn new(store: S) -> Self {
        ClientsRegistrar { store }
    }

    /// Register `registration` in one write scope:
    ///
    /// - no row holds its `client_id`: the client is created, trusted on first
    ///   use, registered at `now`;
    /// - a row holds it and the registration is within the row's
    ///   ([`ClientRegistration::is_within`]): only the row's blanks are
    ///   filled ([`ClientRegistration::fill_blanks_of`]), and a write that
    ///   would change nothing is skipped.
    ///
    /// A registration is never widened or narrowed here, and a `software_id`
    /// is held by one client at most: `$set-context` launches the client
    /// registered under it.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::HostEnsuredClient`] when the `client_id`
    /// is one the host ensures (see [`is_host_ensured_client`]), refused
    /// before anything is read;
    /// [`AuthorizationServerError::ServerDefinedClient`] when the row is one
    /// the server defines;
    /// [`AuthorizationServerError::InvalidClientMetadata`] when the
    /// registration steps outside the row's, presents another `software_id`
    /// than the row's, or would give the client a `software_id` another
    /// client holds. None writes anything.
    pub(crate) fn register(
        &self,
        registration: ClientRegistration,
        now: DateTime<Utc>,
    ) -> Result<RegistrationOutcome, AuthorizationServerError> {
        refuse_host_ensured_client(&registration.client_id)?;
        self.store
            .write(|tx| match tx.client_by_id(&registration.client_id)? {
                None => {
                    let client = registration.into_new_client(now);
                    refuse_software_id_held_by_another(tx, &client)?;
                    tx.insert_client(&client)?;
                    Ok(RegistrationOutcome::Created(client))
                }
                Some(stored) if stored.is_registration_fixed() => {
                    Err(AuthorizationServerError::ServerDefinedClient {
                        client_id: stored.client_id,
                    })
                }
                Some(stored) if !registration.is_within(&stored) => {
                    Err(AuthorizationServerError::InvalidClientMetadata {
                        description: "client_id is registered without some of these \
                                      redirect_uris, grant_types or scope, or not as a \
                                      public client",
                    })
                }
                Some(stored) => {
                    let filled = registration.fill_blanks_of(stored.clone())?;
                    if filled != stored {
                        refuse_software_id_held_by_another(tx, &filled)?;
                        tx.set_client_description(&filled)?;
                    }
                    Ok(RegistrationOutcome::AlreadyRegistered(filled))
                }
            })
    }
}

/// Refuse `client_id` when the host ensures it (see
/// [`is_host_ensured_client`]): the registration endpoint neither registers
/// over nor deletes one.
fn refuse_host_ensured_client(client_id: &str) -> Result<(), AuthorizationServerError> {
    if is_host_ensured_client(client_id) {
        return Err(AuthorizationServerError::HostEnsuredClient {
            client_id: client_id.to_owned(),
        });
    }
    Ok(())
}

/// Refuse `client` unless no other client holds its `software_id`, read in
/// the caller's write scope `tx`. A client with no `software_id` passes.
fn refuse_software_id_held_by_another(
    tx: &mut impl ClientsTx,
    client: &Client,
) -> Result<(), AuthorizationServerError> {
    let Some(software_id) = client.software_id.as_deref() else {
        return Ok(());
    };
    let held_by_another = tx
        .client_ids_with_software_id(software_id)?
        .iter()
        .any(|client_id| *client_id != client.client_id);
    if held_by_another {
        return Err(AuthorizationServerError::InvalidClientMetadata {
            description: "software_id is registered to another client",
        });
    }
    Ok(())
}

/// Delete a client — `DELETE /authorization/register/{clientId}` (RFC 7592),
/// with everything it holds. Holds the [`Revocation`] port for the epoch bumps
/// and the [`OwnerApproval`] port to republish the Owner prompt, alongside
/// the store.
pub(crate) struct ClientsDeleter<S: GrantStore> {
    /// The store the client and everything it holds are in.
    store: S,
    /// The revocation store, whose per-subject epoch ends every live access
    /// token the client holds.
    revocation: Arc<dyn Revocation>,
    /// The port that republishes the Owner prompt once the client's pending
    /// requests are gone.
    owner_approval: Arc<dyn OwnerApproval>,
}

impl<S: GrantStore> ClientsDeleter<S> {
    /// Build the deleter over a store handle, the revocation port and the
    /// republish port, all lifted from the state.
    pub(crate) fn new(
        store: S,
        revocation: Arc<dyn Revocation>,
        owner_approval: Arc<dyn OwnerApproval>,
    ) -> Self {
        ClientsDeleter {
            store,
            revocation,
            owner_approval,
        }
    }

    /// Delete `client_id`, for a caller whose own client is
    /// `caller_client_id`, and end everything it holds:
    ///
    /// 1. bump its revocation epoch, killing its live access tokens;
    /// 2. in one write scope, delete every grant it holds, its authorization
    ///    codes, its requests of every flow (code, device, session widening)
    ///    whatever their state, and the launch contexts bound to it, expire
    ///    its refresh-token families, and delete its row;
    /// 3. republish the Owner prompt, which may have named one of its requests;
    /// 4. bump the epoch again, for a token an exchange that committed between
    ///    the first bump and the write minted after it.
    ///
    /// The bump goes before the write, as in
    /// [`GrantsRevoker::revoke`](super::GrantsRevoker::revoke): one that
    /// over-revokes on a failed delete is recoverable by a retry, while a
    /// delete that commits without its bump leaves live access tokens. Once
    /// the write commits, nothing the client was issued can be redeemed, even
    /// by a client registered again under the same id. An id with no row is
    /// bumped too before it is refused, so a retry after the second bump
    /// failed finishes the delete, though it answers that the client is gone.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::OwnClient`] when `client_id` is the
    /// caller's own; [`AuthorizationServerError::HostEnsuredClient`] when the
    /// host ensures it (see [`is_host_ensured_client`]);
    /// [`AuthorizationServerError::ClientNotFound`] when no client has
    /// `client_id`, or it vanished between the read and the delete;
    /// [`AuthorizationServerError::ServerDefinedClient`] for a client the
    /// server defines. None of them deletes anything. A store or
    /// revocation-store failure, after which the delete can be retried.
    pub(crate) fn delete(
        &self,
        caller_client_id: &str,
        client_id: &str,
        now: DateTime<Utc>,
    ) -> Result<(), AuthorizationServerError> {
        if client_id == caller_client_id {
            return Err(AuthorizationServerError::OwnClient {
                client_id: client_id.to_owned(),
            });
        }
        refuse_host_ensured_client(client_id)?;
        let Some(client) = self.store.read(|tx| tx.client_by_id(client_id))? else {
            self.revoke_live_access_tokens(client_id)?;
            return Err(client_not_found(client_id));
        };
        if client.is_registration_fixed() {
            return Err(AuthorizationServerError::ServerDefinedClient {
                client_id: client.client_id,
            });
        }
        self.revoke_live_access_tokens(client_id)?;
        self.store.write(|tx| {
            let held_grants = tx
                .all_grants()?
                .into_iter()
                .filter(|grant| grant.client_id() == client_id);
            for grant in held_grants {
                tx.delete_authorization_code_grant(grant.id())?;
                tx.delete_device_grant(grant.id())?;
            }
            tx.delete_authorization_codes_for_client(client_id)?;
            tx.delete_requests_for_client(client_id)?;
            tx.delete_launch_contexts_for_client(client_id)?;
            tx.expire_refresh_token_families_for_client(client_id, now)?;
            if tx.delete_client(client_id)? {
                Ok(())
            } else {
                Err(client_not_found(client_id))
            }
        })?;
        self.owner_approval.republish_active();
        self.revoke_live_access_tokens(client_id)
    }

    /// Move `client_id`'s revocation epoch to now.
    fn revoke_live_access_tokens(&self, client_id: &str) -> Result<(), AuthorizationServerError> {
        self.revocation
            .revoke_subject_as_of_now(client_id)
            .map_err(|e| {
                AuthorizationServerError::infrastructure("revoke_subject_as_of_now failed", e)
            })
    }
}

/// No client has `client_id`.
fn client_not_found(client_id: &str) -> AuthorizationServerError {
    AuthorizationServerError::ClientNotFound {
        client_id: client_id.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use url::Url;

    use crate::domain::grant_store::*;
    use proptest::prelude::*;

    use super::*;
    use crate::domain::client::{AllowedGrantType, RegistrationSource};
    use crate::domain::test_fake::{client, FakeGrantStore, RecordingOwnerApproval};

    /// The host app's own client id, one of the essential clients.
    const HOST: &str = crate::WILDFLOWER_HOST_APP_CLIENT_ID;
    /// The browser-session client id, one of the essential clients.
    const BROWSER_SESSION_CLIENT: &str = crate::BROWSER_SESSION_CLIENT_ID;
    /// The launcher's client id, one of the two the host ensures.
    const LAUNCHER: &str = crate::LAUNCHER_CLIENT_ID;

    /// A updater over a fresh fake seeded with `rows`; tests reach the fake
    /// through its `store` field to arrange and observe rows.
    fn updater_with(rows: &[Client]) -> ClientsUpdater<FakeGrantStore> {
        let store = FakeGrantStore::default();
        for row in rows {
            store.tx().upsert_client(row).unwrap();
        }
        ClientsUpdater::new(store)
    }

    /// The instant `seconds` after the Unix epoch.
    fn at(seconds: i64) -> DateTime<Utc> {
        DateTime::from_timestamp(seconds, 0).expect("in-range timestamp")
    }

    /// The `client_id` row as the updater's store holds it.
    fn stored(updater: &ClientsUpdater<FakeGrantStore>, client_id: &str) -> Client {
        updater
            .store
            .tx()
            .client_by_id(client_id)
            .unwrap()
            .expect("client row present")
    }

    /// The stamp every disable in these tests writes, unless a test says
    /// otherwise.
    const NOW: i64 = 5_000;

    /// Disable `client_id`, stamped `stamp` seconds after the epoch.
    fn disable(
        updater: &ClientsUpdater<FakeGrantStore>,
        client_id: &str,
        stamp: i64,
    ) -> Result<ClientView, AuthorizationServerError> {
        updater.set_disabled_at(client_id, Some(at(stamp)))
    }

    /// Re-enable `client_id`.
    fn enable(
        updater: &ClientsUpdater<FakeGrantStore>,
        client_id: &str,
    ) -> Result<ClientView, AuthorizationServerError> {
        updater.set_disabled_at(client_id, None)
    }

    /// The list returns every client in `client_id` order, marks only the
    /// host app, the browser-session client and the host-ensured clients
    /// essential, and marks each client the server keeps with why: the
    /// server-defined ones, essential or not, and the launcher's, which the
    /// host ensures.
    #[test]
    fn list_flags_the_essential_and_the_kept_clients() {
        let store = FakeGrantStore::default();
        let server_defined = |id: &str| Client {
            registration_source: RegistrationSource::ServerDefined,
            ..client(id, &["openid"])
        };
        for row in [
            client("b-app", &["openid"]),
            server_defined(HOST),
            server_defined(BROWSER_SESSION_CLIENT),
            server_defined("c-server-app"),
            client(LAUNCHER, &["openid"]),
            client("a-app", &["openid"]),
        ] {
            store.tx().upsert_client(&row).unwrap();
        }

        let listed = ClientsReader::new(store).list().unwrap();
        let summary: Vec<(&str, bool, Option<KeptClient>)> = listed
            .iter()
            .map(|view| (view.client.client_id.as_str(), view.essential, view.kept))
            .collect();
        assert_eq!(
            summary,
            vec![
                (LAUNCHER, true, Some(KeptClient::HostEnsured)),
                ("a-app", false, None),
                ("b-app", false, None),
                ("c-server-app", false, Some(KeptClient::ServerDefined)),
                (HOST, true, Some(KeptClient::ServerDefined)),
                (
                    BROWSER_SESSION_CLIENT,
                    true,
                    Some(KeptClient::ServerDefined)
                ),
            ]
        );
    }

    /// Disabling stamps only `disabled_at`, enabling clears it, and each call
    /// returns the row exactly as stored.
    #[test]
    fn disable_then_enable_stamps_and_clears_only_disabled_at() {
        let registered = client("app", &["openid", "patient/*.rs"]);
        let updater = updater_with(std::slice::from_ref(&registered));
        let disabled = Client {
            disabled_at: Some(at(NOW)),
            ..registered.clone()
        };

        assert_eq!(
            disable(&updater, "app", NOW),
            Ok(ClientView {
                client: disabled.clone(),
                essential: false,
                kept: None
            })
        );
        assert_eq!(stored(&updater, "app"), disabled);

        assert_eq!(
            enable(&updater, "app"),
            Ok(ClientView {
                client: registered.clone(),
                essential: false,
                kept: None
            })
        );
        assert_eq!(stored(&updater, "app"), registered);
    }

    /// A second disable, a second later, leaves the first stamp in both the
    /// answer and the row.
    #[test]
    fn a_repeated_disable_keeps_the_first_timestamp() {
        let updater = updater_with(&[client("app", &["openid"])]);
        disable(&updater, "app", NOW).unwrap();
        let repeated = disable(&updater, "app", NOW + 1);
        assert_eq!(repeated.unwrap().client.disabled_at, Some(at(NOW)));
        assert_eq!(stored(&updater, "app").disabled_at, Some(at(NOW)));
    }

    /// Enabling a client that is not disabled leaves its row as registered.
    #[test]
    fn enabling_an_enabled_client_is_a_no_op() {
        let registered = client("app", &["openid"]);
        let updater = updater_with(std::slice::from_ref(&registered));
        enable(&updater, "app").unwrap();
        assert_eq!(stored(&updater, "app"), registered);
    }

    /// Disabling and enabling an unregistered client are both
    /// `ClientNotFound`, and neither creates a row.
    #[test]
    fn an_unknown_client_is_client_not_found_either_way() {
        let updater = updater_with(&[]);
        let not_found = Err(AuthorizationServerError::ClientNotFound {
            client_id: "ghost".to_owned(),
        });
        assert_eq!(disable(&updater, "ghost", NOW), not_found);
        assert_eq!(enable(&updater, "ghost"), not_found);
        assert!(
            updater.store.tx().list_clients().unwrap().is_empty(),
            "nothing created"
        );
    }

    /// For each essential client, a disable is `EssentialClient` and writes
    /// nothing; an enable succeeds and reports it essential.
    #[test]
    fn an_essential_client_cannot_be_disabled_but_can_be_enabled() {
        // These rows are trusted on first use, so the host app's and the
        // browser-session client's are not kept, unlike the seeded ones.
        for (essential_client_id, kept) in [
            (HOST, None),
            (BROWSER_SESSION_CLIENT, None),
            (crate::LAUNCHER_CLIENT_ID, Some(KeptClient::HostEnsured)),
            (
                crate::AUTHORIZATION_APP_CLIENT_ID,
                Some(KeptClient::HostEnsured),
            ),
        ] {
            let essential_client = client(essential_client_id, &["openid"]);
            let updater = updater_with(std::slice::from_ref(&essential_client));

            assert_eq!(
                disable(&updater, essential_client_id, NOW),
                Err(AuthorizationServerError::EssentialClient {
                    client_id: essential_client_id.to_owned()
                }),
            );
            assert_eq!(
                stored(&updater, essential_client_id),
                essential_client,
                "nothing written"
            );
            // Enabling it stays allowed — an essential client disabled out of
            // band (direct SQL) can still be recovered.
            assert_eq!(
                enable(&updater, essential_client_id),
                Ok(ClientView {
                    client: essential_client,
                    essential: true,
                    kept
                })
            );
        }
    }

    /// Two registered clients and one id (`ghost`) that is never registered.
    const IDS: [&str; 3] = ["app-a", "app-b", "ghost"];

    proptest! {
        /// Any sequence of disables and enables — each step an index into
        /// `IDS` and the stamp to disable with (`None` enables) — leaves each
        /// client's `disabled_at` equal to a simple model: the stamp of the
        /// first disable since the last enable, or `None`. No step touches any
        /// other field or creates a row. Each step returns the row as stored;
        /// every step naming the unregistered id is `ClientNotFound`.
        #[test]
        fn disable_and_enable_match_the_model(
            steps in prop::collection::vec(
                (0..IDS.len(), prop::option::of(0..10_000i64)),
                0..24,
            ),
        ) {
            let registered = [client(IDS[0], &["openid"]), client(IDS[1], &["patient/*.rs"])];
            let updater = updater_with(&registered);
            let mut model: [Option<DateTime<Utc>>; 2] = [None, None];

            for (index, stamp) in steps {
                if let Some(slot) = model.get_mut(index) {
                    *slot = stamp.map(|stamp| slot.unwrap_or(at(stamp)));
                }
                let result = updater.set_disabled_at(IDS[index], stamp.map(at));
                match (registered.get(index), model.get(index)) {
                    (Some(row), Some(&disabled_at)) => {
                        let expected = ClientView {
                            client: Client { disabled_at, ..row.clone() },
                            essential: false,
                            kept: None,
                        };
                        prop_assert_eq!(result, Ok(expected));
                    }
                    _ => {
                        let not_found = AuthorizationServerError::ClientNotFound { client_id: IDS[index].to_owned() };
                        prop_assert_eq!(result, Err(not_found));
                    }
                }
            }

            for (row, disabled_at) in registered.iter().zip(model) {
                prop_assert_eq!(stored(&updater, &row.client_id), Client { disabled_at, ..row.clone() });
            }
            prop_assert_eq!(updater.store.tx().list_clients().unwrap().len(), registered.len());
        }
    }

    /// Setting a refresh policy replaces only the policy, an essential
    /// client's included, and answers with the row as stored; an unknown
    /// client is `ClientNotFound` and gets no row.
    #[test]
    fn set_refresh_policy_replaces_only_the_policy() {
        use chrono::Duration;

        let registered = client("app", &["openid"]);
        let essential_client = client(HOST, &["openid"]);
        let updater = updater_with(&[registered.clone(), essential_client.clone()]);
        let refresh_policy = RefreshPolicy {
            idle_ttl: Some(Duration::minutes(30)),
            max_ttl: Some(Duration::days(1)),
            ends_with_browser_session: true,
        };

        for (row, essential) in [(registered, false), (essential_client, true)] {
            let changed = Client {
                refresh_policy,
                ..row.clone()
            };
            assert_eq!(
                updater.set_refresh_policy(&row.client_id, refresh_policy),
                Ok(ClientView {
                    client: changed.clone(),
                    essential,
                    kept: None
                })
            );
            assert_eq!(stored(&updater, &row.client_id), changed);
        }
        assert_eq!(
            updater.set_refresh_policy("ghost", refresh_policy),
            Err(AuthorizationServerError::ClientNotFound {
                client_id: "ghost".to_owned()
            })
        );
        assert_eq!(updater.store.tx().list_clients().unwrap().len(), 2);
    }

    /// The revocation port, recording each subject whose epoch is bumped.
    #[derive(Default)]
    struct SubjectsRevoked(std::sync::Mutex<Vec<String>>);

    impl Revocation for SubjectsRevoked {
        fn revoke_jti(
            &self,
            _jti: &str,
            _revoked_as_of: DateTime<Utc>,
            _token_expires_at: DateTime<Utc>,
            _reason: &str,
        ) -> Result<(), String> {
            unreachable!("a client delete revokes a subject")
        }

        fn revoke_subject_as_of_now(&self, subject: &str) -> Result<(), String> {
            self.0.lock().expect("lock").push(subject.to_owned());
            Ok(())
        }
    }

    /// A registration of `client_id` matching the shared client fixture's
    /// redirect and grant types, allowed `scopes`.
    fn registration_of(client_id: &str, scopes: &[&str]) -> ClientRegistration {
        ClientRegistration {
            client_id: client_id.to_owned(),
            name: Some("Catalog App".to_owned()),
            redirect_uris: client(client_id, scopes).redirect_uris,
            allowed_scopes: scopes.iter().map(|scope| (*scope).to_owned()).collect(),
            allowed_grant_types: AllowedGrantType::ALL.to_vec(),
            software_id: Some("catalog-entry".to_owned()),
            initiate_login_uri: Some(at_app("launch")),
            logo_uri: Some(at_app("logo.png")),
        }
    }

    /// The page `path` of the registered app's own origin.
    fn at_app(path: &str) -> Url {
        Url::parse("https://app.example/")
            .and_then(|root| root.join(path))
            .expect("a URL")
    }

    /// `get` answers the stored row, disabled or not, and `ClientNotFound`
    /// for an unknown id.
    #[test]
    fn get_returns_the_row_or_client_not_found() {
        let store = FakeGrantStore::default();
        let disabled = Client {
            disabled_at: Some(at(NOW)),
            ..client("app", &["openid"])
        };
        store.tx().upsert_client(&disabled).unwrap();
        let reader = ClientsReader::new(store);

        assert_eq!(reader.get("app"), Ok(disabled));
        assert_eq!(
            reader.get("ghost"),
            Err(AuthorizationServerError::ClientNotFound {
                client_id: "ghost".to_owned()
            })
        );
    }

    /// An id no row holds is registered as a new client, stored exactly as
    /// answered.
    #[test]
    fn register_creates_a_client_no_row_holds() {
        let registrar = ClientsRegistrar::new(FakeGrantStore::default());
        let registration = registration_of("app", &["openid"]);

        let registered = registrar.register(registration.clone(), at(NOW));

        let expected = registration.into_new_client(at(NOW));
        assert_eq!(
            registered,
            Ok(RegistrationOutcome::Created(expected.clone()))
        );
        assert_eq!(
            registrar.store.tx().client_by_id("app").unwrap(),
            Some(expected)
        );
    }

    /// Registering inside a stored client's registration fills only its empty
    /// `software_id`, launch address and logo: its real name, registration time, disable and refresh
    /// policy stand, and the answer says it was already registered.
    #[test]
    fn register_within_a_stored_registration_fills_only_its_blanks() {
        let store = FakeGrantStore::default();
        let stored = Client {
            disabled_at: Some(at(NOW)),
            ..client("app", &["openid", "patient/*.rs"])
        };
        store.tx().upsert_client(&stored).unwrap();
        let registrar = ClientsRegistrar::new(store);

        let registered = registrar.register(
            registration_of("app", &["patient/Observation.rs", "openid"]),
            at(NOW + 1),
        );

        let filled = Client {
            software_id: Some("catalog-entry".to_owned()),
            initiate_login_uri: Some(at_app("launch")),
            logo_uri: Some(at_app("logo.png")),
            ..stored
        };
        assert_eq!(
            registered,
            Ok(RegistrationOutcome::AlreadyRegistered(filled.clone()))
        );
        assert_eq!(
            registrar.store.tx().client_by_id("app").unwrap(),
            Some(filled)
        );
    }

    /// A registration outside a stored client's, or naming another
    /// `software_id` than its own, is `InvalidClientMetadata`, and a
    /// server-defined client is `ServerDefinedClient` whatever is presented;
    /// none writes anything.
    #[test]
    fn register_refuses_a_wider_registration_another_software_id_and_a_server_defined_client() {
        let store = FakeGrantStore::default();
        let stored = Client {
            software_id: Some("app-entry".to_owned()),
            ..client("app", &["openid"])
        };
        let server_defined = Client {
            registration_source: RegistrationSource::ServerDefined,
            ..client(HOST, &["openid"])
        };
        store.tx().upsert_client(&stored).unwrap();
        store.tx().upsert_client(&server_defined).unwrap();
        let registrar = ClientsRegistrar::new(store);

        for refused in [
            registration_of("app", &["openid", "launch"]),
            registration_of("app", &["openid"]),
        ] {
            assert!(
                matches!(
                    registrar.register(refused.clone(), at(NOW)),
                    Err(AuthorizationServerError::InvalidClientMetadata { .. })
                ),
                "{refused:?}"
            );
        }
        assert_eq!(
            registrar.register(registration_of(HOST, &["openid"]), at(NOW)),
            Err(AuthorizationServerError::ServerDefinedClient {
                client_id: HOST.to_owned()
            })
        );
        assert_eq!(
            registrar.store.tx().list_clients().unwrap(),
            vec![stored, server_defined]
        );
    }

    /// A registration naming a client the host ensures is
    /// `HostEnsuredClient`, within its row or not, and whether or not the row
    /// exists; nothing is written.
    #[test]
    fn register_refuses_a_host_ensured_client() {
        let store = FakeGrantStore::default();
        let launcher = client(crate::LAUNCHER_CLIENT_ID, &["launch"]);
        store.tx().upsert_client(&launcher).unwrap();
        let registrar = ClientsRegistrar::new(store);

        for client_id in [
            crate::LAUNCHER_CLIENT_ID,
            crate::AUTHORIZATION_APP_CLIENT_ID,
        ] {
            assert_eq!(
                registrar.register(registration_of(client_id, &["launch"]), at(NOW)),
                Err(AuthorizationServerError::HostEnsuredClient {
                    client_id: client_id.to_owned()
                })
            );
        }
        assert_eq!(registrar.store.tx().list_clients().unwrap(), vec![launcher]);
    }

    /// A `software_id` another client holds is refused, for a new client and
    /// for one whose blank `software_id` it would fill, and nothing is
    /// written; a client re-registering with its own is answered as before.
    #[test]
    fn register_refuses_a_software_id_another_client_holds() {
        let store = FakeGrantStore::default();
        let holder = Client {
            software_id: Some("catalog-entry".to_owned()),
            initiate_login_uri: Some(at_app("launch")),
            logo_uri: Some(at_app("logo.png")),
            ..client("holder", &["openid"])
        };
        let blank = client("blank", &["openid"]);
        store.tx().upsert_client(&holder).unwrap();
        store.tx().upsert_client(&blank).unwrap();
        let registrar = ClientsRegistrar::new(store);

        for client_id in ["newcomer", "blank"] {
            assert_eq!(
                registrar.register(registration_of(client_id, &["openid"]), at(NOW)),
                Err(AuthorizationServerError::InvalidClientMetadata {
                    description: "software_id is registered to another client",
                }),
                "{client_id}"
            );
        }
        assert_eq!(
            registrar.register(registration_of("holder", &["openid"]), at(NOW)),
            Ok(RegistrationOutcome::AlreadyRegistered(holder.clone()))
        );
        assert_eq!(
            registrar.store.tx().list_clients().unwrap(),
            vec![blank, holder]
        );
    }

    /// A deleter over `store`, recording the epochs it bumps and the Owner
    /// prompts it republishes.
    fn deleter_over(
        store: FakeGrantStore,
    ) -> (
        ClientsDeleter<FakeGrantStore>,
        Arc<SubjectsRevoked>,
        Arc<RecordingOwnerApproval>,
    ) {
        let revocation = Arc::new(SubjectsRevoked::default());
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        let deleter = ClientsDeleter::new(store, revocation.clone(), owner_approval.clone());
        (deleter, revocation, owner_approval)
    }

    /// Deleting a client ends everything it holds and nothing another client
    /// holds: its grants, codes, requests and bound launches go, its families expire, its row
    /// goes, its epoch is bumped before and after the write, and the Owner
    /// prompt is republished.
    #[test]
    fn delete_ends_everything_the_client_holds() {
        use crate::domain::authorization_code::AuthorizationCode;
        use crate::domain::authorization_request::RequestStatus;
        use crate::domain::grant::{DeviceGrant, PatientLimit};
        use crate::domain::launch_context::LaunchContext;
        use crate::domain::refresh_token::{RefreshToken, RefreshTokenFamily};
        use crate::domain::test_fake::{code_grant, code_request, device_request};

        let store = FakeGrantStore::default();
        store
            .tx()
            .upsert_client(&client("client", &["openid"]))
            .unwrap();
        store
            .tx()
            .upsert_client(&client("other", &["openid"]))
            .unwrap();
        store
            .tx()
            .create_authorization_code_grant(&code_grant("code-grant", "client"))
            .unwrap();
        store
            .tx()
            .create_device_grant(&DeviceGrant {
                id: "device-grant".to_owned(),
                client_id: "client".to_owned(),
                scopes: vec!["openid".to_owned()],
                granted_at: at(NOW),
                last_used_at: None,
                patient_limit: PatientLimit::nobody(),
                device_name: "Watch".to_owned(),
            })
            .unwrap();
        store
            .tx()
            .create_authorization_code_grant(&code_grant("other-grant", "other"))
            .unwrap();
        let code_requested = code_request(
            "code-request",
            RequestStatus::Approved,
            Utc::now() + chrono::Duration::minutes(5),
        );
        store.tx().insert_code_request(&code_requested).unwrap();
        store
            .tx()
            .insert_device_request(&device_request(
                "device-request",
                "ABCD-EFGH",
                RequestStatus::Approved,
            ))
            .unwrap();
        store
            .tx()
            .issue_authorization_code(&AuthorizationCode {
                code: "code".to_owned(),
                request_id: "code-request".to_owned(),
                client_id: "client".to_owned(),
                redirect_uri: client("client", &[]).redirect_uris[0].clone(),
                code_challenge: "challenge".to_owned(),
                granted_scopes: vec!["read".to_owned()],
                patient: None,
                issued_at: Utc::now(),
                expires_at: Utc::now() + chrono::Duration::minutes(1),
                sid: "sid-1".to_owned(),
            })
            .unwrap();
        store
            .tx()
            .insert_refresh_token_family_row(&RefreshTokenFamily {
                family_id: "family".to_owned(),
                client_id: "client".to_owned(),
                scopes: vec!["openid".to_owned()],
                patient: None,
                issued_at: at(NOW),
                expires_at: at(NOW + 86_400),
                authorization_code_hash: None,
                grant_id: Some("code-grant".to_owned()),
                sid: None,
            })
            .unwrap();
        store
            .tx()
            .insert_refresh_token(&RefreshToken {
                token_hash: "live".to_owned(),
                family_id: "family".to_owned(),
                issued_at: at(NOW),
                consumed_at: None,
            })
            .unwrap();
        for launch in [
            LaunchContext::for_client("client-launch".to_owned(), "client", None, Utc::now()),
            LaunchContext::for_client("other-launch".to_owned(), "other", None, Utc::now()),
            LaunchContext::for_server_launcher("any-client-launch".to_owned(), Utc::now()),
        ] {
            store.tx().insert_launch_context(&launch).unwrap();
        }
        let (deleter, revocation, owner_approval) = deleter_over(store);

        assert_eq!(deleter.delete("caller", "client", at(NOW + 1)), Ok(()));

        let mut tx = deleter.store.tx();
        assert_eq!(tx.client_by_id("client").unwrap(), None);
        assert!(tx.client_by_id("other").unwrap().is_some());
        let remaining_grant_ids: Vec<String> = tx
            .all_grants()
            .unwrap()
            .iter()
            .map(|grant| grant.id().to_owned())
            .collect();
        assert_eq!(remaining_grant_ids, ["other-grant"]);
        assert_eq!(
            tx.authorization_code_by_request_id("code-request").unwrap(),
            None
        );
        assert_eq!(tx.code_request_by_id("code-request").unwrap(), None);
        assert_eq!(tx.device_request_by_id("device-request").unwrap(), None);
        assert_eq!(tx.launch_context_by_nonce("client-launch").unwrap(), None);
        assert!(tx
            .launch_context_by_nonce("other-launch")
            .unwrap()
            .is_some());
        assert!(tx
            .launch_context_by_nonce("any-client-launch")
            .unwrap()
            .is_some());
        let (_token, family) = tx
            .refresh_token_with_family_by_hash("live")
            .unwrap()
            .expect("the family row is kept");
        assert_eq!(family.expires_at, at(NOW + 1));
        assert_eq!(
            *revocation.0.lock().unwrap(),
            ["client".to_owned(), "client".to_owned()],
            "bumped before and after the write"
        );
        assert_eq!(owner_approval.count(), 1);
    }

    /// The revocation port, failing its second bump and recording the subjects
    /// of the others.
    #[derive(Default)]
    struct SecondBumpFails {
        /// How many bumps were asked for.
        asked: std::sync::atomic::AtomicU32,
        /// The bumps that landed.
        landed: SubjectsRevoked,
    }

    impl Revocation for SecondBumpFails {
        fn revoke_jti(
            &self,
            _jti: &str,
            _revoked_as_of: DateTime<Utc>,
            _token_expires_at: DateTime<Utc>,
            _reason: &str,
        ) -> Result<(), String> {
            unreachable!("a client delete revokes a subject")
        }

        fn revoke_subject_as_of_now(&self, subject: &str) -> Result<(), String> {
            if self.asked.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 1 {
                return Err("the revocation store is busy".to_owned());
            }
            self.landed.revoke_subject_as_of_now(subject)
        }
    }

    /// When the bump after the write fails, the client is gone and the Owner
    /// prompt already republished; deleting it again lands the missing bump,
    /// and answers `ClientNotFound`.
    #[test]
    fn deleting_again_lands_a_second_bump_that_failed() {
        let store = FakeGrantStore::default();
        store
            .tx()
            .upsert_client(&client("client", &["openid"]))
            .unwrap();
        let revocation = Arc::new(SecondBumpFails::default());
        let owner_approval = Arc::new(RecordingOwnerApproval::default());
        let deleter = ClientsDeleter::new(store, revocation.clone(), owner_approval.clone());

        assert!(matches!(
            deleter.delete("caller", "client", at(NOW)),
            Err(AuthorizationServerError::Infrastructure { .. })
        ));
        assert_eq!(deleter.store.tx().client_by_id("client").unwrap(), None);
        assert_eq!(owner_approval.count(), 1);
        assert_eq!(*revocation.landed.0.lock().unwrap(), ["client"]);

        assert_eq!(
            deleter.delete("caller", "client", at(NOW)),
            Err(AuthorizationServerError::ClientNotFound {
                client_id: "client".to_owned()
            })
        );
        assert_eq!(*revocation.landed.0.lock().unwrap(), ["client", "client"]);
    }

    /// The caller's own client is `OwnClient`, a server-defined client
    /// `ServerDefinedClient` and an unknown one `ClientNotFound`; none deletes
    /// anything or republishes, and only the unknown one's epoch is bumped.
    #[test]
    fn delete_refuses_the_callers_own_a_server_defined_or_an_unknown_client() {
        let store = FakeGrantStore::default();
        let server_defined = Client {
            registration_source: RegistrationSource::ServerDefined,
            ..client(HOST, &["openid"])
        };
        let callers_own = client("launcher", &["openid"]);
        store.tx().upsert_client(&server_defined).unwrap();
        store.tx().upsert_client(&callers_own).unwrap();
        let (deleter, revocation, owner_approval) = deleter_over(store);

        assert_eq!(
            deleter.delete("launcher", "launcher", at(NOW)),
            Err(AuthorizationServerError::OwnClient {
                client_id: "launcher".to_owned()
            })
        );
        assert_eq!(
            deleter.delete("launcher", HOST, at(NOW)),
            Err(AuthorizationServerError::ServerDefinedClient {
                client_id: HOST.to_owned()
            })
        );
        assert_eq!(
            deleter.delete("launcher", "ghost", at(NOW)),
            Err(AuthorizationServerError::ClientNotFound {
                client_id: "ghost".to_owned()
            })
        );
        assert_eq!(*revocation.0.lock().unwrap(), ["ghost"]);
        assert_eq!(owner_approval.count(), 0);
        assert_eq!(
            deleter.store.tx().list_clients().unwrap(),
            vec![server_defined, callers_own]
        );
    }

    /// A client the host ensures is `HostEnsuredClient`, though it is trusted
    /// on first use; nothing is revoked, deleted or republished.
    #[test]
    fn delete_refuses_a_host_ensured_client() {
        let store = FakeGrantStore::default();
        let ensured = [
            client(crate::LAUNCHER_CLIENT_ID, &["launch"]),
            client(crate::AUTHORIZATION_APP_CLIENT_ID, &["openid"]),
        ];
        for row in &ensured {
            store.tx().upsert_client(row).unwrap();
        }
        let (deleter, revocation, owner_approval) = deleter_over(store);

        for row in &ensured {
            assert_eq!(
                deleter.delete("server-docs", &row.client_id, at(NOW)),
                Err(AuthorizationServerError::HostEnsuredClient {
                    client_id: row.client_id.clone()
                })
            );
        }
        assert!(revocation.0.lock().unwrap().is_empty());
        assert_eq!(owner_approval.count(), 0);
        assert_eq!(deleter.store.tx().list_clients().unwrap(), ensured);
    }
}
