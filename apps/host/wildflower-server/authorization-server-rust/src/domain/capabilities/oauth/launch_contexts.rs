//! [`LaunchContexts`] — the SMART App Launch contexts this server hands out:
//! minted in-process when an app is launched, consumed single-use by the
//! `/oauth/authorize` request that presents the `launch` value. The authorization server
//! owns the `launch_contexts` table; every other slice reaches it through the
//! public mint-only [`LaunchContextMinter`](crate::LaunchContextMinter) binding.

use chrono::{DateTime, Utc};

use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::grant_store::{ClientsTx, LaunchContextsTx};
use crate::domain::launch_context::{LaunchContext, LaunchRefusal, SoftwareIdRefusal};
use crate::domain::GrantStore;

/// Mint launch contexts. Generic over the store port so it's unit-testable
/// against the fake; the [`LaunchContextMinter`](crate::LaunchContextMinter)
/// binding instantiates it over the concrete `SqliteGrantStore`.
#[derive(Clone)]
pub(crate) struct LaunchContexts<S: GrantStore> {
    /// The store holding the `launch_contexts` table, which each mint writes
    /// to and prunes.
    store: S,
}

impl<S: GrantStore> LaunchContexts<S> {
    /// Build it over a store handle.
    pub(crate) fn new(store: S) -> Self {
        LaunchContexts { store }
    }

    /// Persist a fresh launch context `nonce` for `client_id`, binding no
    /// patient and expiring
    /// [`LAUNCH_CONTEXT_TTL`](crate::domain::launch_context::LAUNCH_CONTEXT_TTL)
    /// after `now`, and return it. Contexts already expired at `now` are pruned
    /// in the same scope. The caller generates `nonce` (a CSPRNG opaque
    /// token) so tests can inject a known value.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] on a store failure.
    pub(crate) fn mint(
        &self,
        client_id: &str,
        nonce: String,
        now: DateTime<Utc>,
    ) -> Result<LaunchContext, AuthorizationServerError> {
        self.insert_and_prune_expired(LaunchContext::for_client(nonce, client_id, None, now), now)
    }

    /// Persist a fresh launch context `nonce` for the base's launch of a
    /// server's launcher, and return it. Any client may consume it: the
    /// launcher can be any app the Owner set, so the base can't name its
    /// client. Otherwise as [`LaunchContexts::mint`]: no patient, the same
    /// expiry, the same prune.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] on a store failure.
    pub(crate) fn mint_for_server_launcher(
        &self,
        nonce: String,
        now: DateTime<Utc>,
    ) -> Result<LaunchContext, AuthorizationServerError> {
        self.insert_and_prune_expired(LaunchContext::for_server_launcher(nonce, now), now)
    }

    /// Persist a fresh launch context `nonce` for the one client registered
    /// with `software_id`, binding `patient` when given, and return it.
    /// `patient` must be a bare `Patient` id, as
    /// [`LaunchContext`]'s `patient` says; `$set-context` reads it from a
    /// reference to a patient on this server. Otherwise as
    /// [`LaunchContexts::mint`]: the same expiry, the same prune. The client
    /// is read in the write scope the launch is inserted in. Unless exactly
    /// one client has `software_id` and it isn't disabled, nothing is written
    /// and the [`SoftwareIdRefusal`] says why. Registration keeps a
    /// `software_id` to one client; the lookup still checks.
    ///
    /// The outer `Result` is the store's; the inner one is the launch's answer.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] on a store failure.
    pub(crate) fn mint_for_software_id(
        &self,
        software_id: &str,
        patient: Option<String>,
        nonce: String,
        now: DateTime<Utc>,
    ) -> Result<Result<LaunchContext, SoftwareIdRefusal>, AuthorizationServerError> {
        self.store.write(|tx| {
            let client_id = match tx.client_ids_with_software_id(software_id)?.as_slice() {
                [client_id] => client_id.clone(),
                [] => return Ok(Err(SoftwareIdRefusal::NoClient)),
                [_, _, ..] => return Ok(Err(SoftwareIdRefusal::SeveralClients)),
            };
            if tx.is_client_disabled(&client_id)? {
                return Ok(Err(SoftwareIdRefusal::ClientDisabled));
            }
            let launch_context = LaunchContext::for_client(nonce, &client_id, patient, now);
            insert_pruning_expired(tx, &launch_context, now)?;
            Ok(Ok(launch_context))
        })
    }

    /// Insert `launch_context`, deleting the contexts expired at `now` in the
    /// same scope, and return it.
    fn insert_and_prune_expired(
        &self,
        launch_context: LaunchContext,
        now: DateTime<Utc>,
    ) -> Result<LaunchContext, AuthorizationServerError> {
        self.store
            .write(|tx| insert_pruning_expired(tx, &launch_context, now))?;
        Ok(launch_context)
    }
}

/// Insert `launch_context` in the caller's write scope `tx`, deleting the
/// contexts expired at `now` first.
fn insert_pruning_expired(
    tx: &mut impl LaunchContextsTx,
    launch_context: &LaunchContext,
    now: DateTime<Utc>,
) -> Result<(), AuthorizationServerError> {
    tx.delete_launch_contexts_expired_by(now)?;
    tx.insert_launch_context(launch_context)
}

/// Consume the launch `nonce` for `client_id` at `now`, in the caller's write
/// scope `tx`: the context, now stamped consumed, iff it was minted for
/// `client_id` or for the server launcher and is unconsumed and unexpired.
/// Otherwise nothing changes, and the [`LaunchRefusal`] says why. A context
/// presented by the wrong client therefore stays consumable by its own.
/// `/oauth/authorize` calls this inside its own write scope, so a request
/// refused after the consume rolls back and leaves the launch unspent.
///
/// The consume is one conditional update, so of two racing consumes exactly
/// one wins. Only when it finds nothing is the row read back to classify the
/// refusal, checking in this order: no row is
/// [`Unknown`](LaunchRefusal::Unknown), another client's launch is
/// [`ForAnotherApp`](LaunchRefusal::ForAnotherApp) (so its state is never
/// told), then [`AlreadyUsed`](LaunchRefusal::AlreadyUsed), then
/// [`Expired`](LaunchRefusal::Expired). A launch pruned after expiring is
/// gone, so it reads as unknown.
///
/// The outer `Result` is the store's; the inner one is the launch's answer.
///
/// # Errors
///
/// [`AuthorizationServerError::Infrastructure`] on a store failure, or when
/// the conditional update refused a row that passes all four checks, which
/// can't happen.
pub(crate) fn consume_launch(
    tx: &mut impl LaunchContextsTx,
    nonce: &str,
    client_id: &str,
    now: DateTime<Utc>,
) -> Result<Result<LaunchContext, LaunchRefusal>, AuthorizationServerError> {
    if let Some(consumed) = tx.consume_launch_context(nonce, client_id, now)? {
        return Ok(Ok(consumed));
    }
    let refusal = match tx.launch_context_by_nonce(nonce)? {
        None => LaunchRefusal::Unknown,
        Some(stored) if !stored.admits_client(client_id) => LaunchRefusal::ForAnotherApp,
        Some(stored) if stored.consumed_at.is_some() => LaunchRefusal::AlreadyUsed,
        Some(stored) if stored.expires_at <= now => LaunchRefusal::Expired,
        Some(_) => {
            return Err(AuthorizationServerError::infrastructure(
                "consume_launch_context",
                "refused a launch that is admitted, unconsumed and unexpired",
            ))
        }
    };
    Ok(Err(refusal))
}

#[cfg(test)]
mod tests {
    use crate::domain::grant_store::*;
    use chrono::Duration;

    use super::*;
    use crate::domain::client::Client;
    use crate::domain::launch_context::LAUNCH_CONTEXT_TTL;
    use crate::domain::test_fake::{client, FakeGrantStore};

    /// Consume `nonce` for `client_id` at `now` in `launch_contexts`' store, as
    /// `/oauth/authorize` does inside its scope.
    fn consume(
        launch_contexts: &LaunchContexts<FakeGrantStore>,
        nonce: &str,
        client_id: &str,
        now: DateTime<Utc>,
    ) -> Result<Result<LaunchContext, LaunchRefusal>, AuthorizationServerError> {
        launch_contexts
            .store
            .write(|tx| consume_launch(tx, nonce, client_id, now))
    }

    /// A minted context is unbound to any patient, expires after the TTL, and
    /// is consumed once by its own client.
    #[test]
    fn a_minted_context_is_consumed_once_by_its_client() {
        let store = FakeGrantStore::default();
        let launch_contexts = LaunchContexts::new(store);
        let now = Utc::now();
        let minted = launch_contexts
            .mint("app", "nonce-1".to_owned(), now)
            .expect("mint");
        assert_eq!(minted.client_id(), Some("app"));
        assert_eq!(minted.patient(), None);
        assert_eq!(minted.expires_at, now + LAUNCH_CONTEXT_TTL);

        assert_eq!(
            consume(&launch_contexts, "nonce-1", "other-app", now).unwrap(),
            Err(LaunchRefusal::ForAnotherApp),
            "another client can't consume it"
        );
        let consumed = consume(&launch_contexts, "nonce-1", "app", now)
            .unwrap()
            .expect("its own client consumes it");
        assert_eq!(consumed.consumed_at, Some(now));
        assert_eq!(
            consume(&launch_contexts, "nonce-1", "app", now).unwrap(),
            Err(LaunchRefusal::AlreadyUsed),
            "a replay is refused"
        );
    }

    /// A context minted for the server launcher binds no patient and is consumed once,
    /// by whichever client presents it first.
    #[test]
    fn a_context_for_the_server_launcher_is_consumed_once_by_any_client() {
        let store = FakeGrantStore::default();
        let launch_contexts = LaunchContexts::new(store);
        let now = Utc::now();
        let minted = launch_contexts
            .mint_for_server_launcher("nonce-1".to_owned(), now)
            .expect("mint");
        assert_eq!(minted.client_id(), None);
        assert_eq!(minted.patient(), None);
        assert_eq!(minted.expires_at, now + LAUNCH_CONTEXT_TTL);

        let consumed = consume(&launch_contexts, "nonce-1", "other-app", now)
            .unwrap()
            .expect("any client consumes it");
        assert_eq!(consumed.consumed_at, Some(now));
        assert_eq!(
            consume(&launch_contexts, "nonce-1", "app", now).unwrap(),
            Err(LaunchRefusal::AlreadyUsed),
            "a second client is refused"
        );
    }

    /// Register a client `client_id` with `software_id` in `store`.
    fn register_with_software_id(store: &FakeGrantStore, client_id: &str, software_id: &str) {
        let client = Client {
            software_id: Some(software_id.to_owned()),
            ..client(client_id, &["openid"])
        };
        store
            .write(|tx| tx.insert_client(&client))
            .expect("insert client");
    }

    /// A context minted for a `software_id` is for the one client registered
    /// with it, binds the patient it was minted with, expires after the TTL,
    /// and is consumed once, by that client only.
    #[test]
    fn a_context_for_a_software_id_is_for_its_one_client() {
        let store = FakeGrantStore::default();
        register_with_software_id(&store, "app", "catalog-entry");
        register_with_software_id(&store, "other-app", "other-entry");
        let launch_contexts = LaunchContexts::new(store);
        let now = Utc::now();

        let minted = launch_contexts
            .mint_for_software_id(
                "catalog-entry",
                Some("ada".to_owned()),
                "nonce-1".to_owned(),
                now,
            )
            .expect("store")
            .expect("one client has the software_id");
        assert_eq!(
            minted,
            LaunchContext::for_client("nonce-1".to_owned(), "app", Some("ada".to_owned()), now)
        );
        assert_eq!(minted.expires_at, now + LAUNCH_CONTEXT_TTL);

        assert_eq!(
            consume(&launch_contexts, "nonce-1", "other-app", now).unwrap(),
            Err(LaunchRefusal::ForAnotherApp),
            "another client can't consume it"
        );
        let consumed = consume(&launch_contexts, "nonce-1", "app", now)
            .unwrap()
            .expect("its own client consumes it");
        assert_eq!(consumed.patient(), Some("ada"));
        assert_eq!(
            consume(&launch_contexts, "nonce-1", "app", now).unwrap(),
            Err(LaunchRefusal::AlreadyUsed),
            "a replay is refused"
        );
    }

    /// Unless exactly one client has the `software_id` and it isn't
    /// disabled, the mint is refused and writes nothing. Registration keeps
    /// a `software_id` to one client; the fake store doesn't, so the
    /// lookup's own check is seen here.
    #[test]
    fn a_software_id_with_no_client_several_or_a_disabled_one_mints_nothing() {
        let store = FakeGrantStore::default();
        register_with_software_id(&store, "app", "shared-entry");
        register_with_software_id(&store, "copycat", "shared-entry");
        register_with_software_id(&store, "disabled-app", "disabled-entry");
        store
            .write(|tx| tx.set_client_disabled("disabled-app", Some(Utc::now())))
            .expect("disable");
        let launch_contexts = LaunchContexts::new(store);
        let now = Utc::now();

        for (software_id, refusal) in [
            ("unregistered-entry", SoftwareIdRefusal::NoClient),
            ("shared-entry", SoftwareIdRefusal::SeveralClients),
            ("disabled-entry", SoftwareIdRefusal::ClientDisabled),
        ] {
            assert_eq!(
                launch_contexts
                    .mint_for_software_id(software_id, None, software_id.to_owned(), now)
                    .expect("store"),
                Err(refusal),
                "{software_id}"
            );
            for client_id in ["app", "disabled-app"] {
                assert_eq!(
                    consume(&launch_contexts, software_id, client_id, now).unwrap(),
                    Err(LaunchRefusal::Unknown),
                    "nothing was minted for {software_id}"
                );
            }
        }
    }

    /// Minting prunes the contexts already expired, and keeps live ones.
    #[test]
    fn minting_prunes_expired_contexts() {
        let store = FakeGrantStore::default();
        let launch_contexts = LaunchContexts::new(store);
        let now = Utc::now();
        launch_contexts
            .mint("app", "old".to_owned(), now - LAUNCH_CONTEXT_TTL)
            .expect("mint old");
        launch_contexts
            .mint("app", "recent".to_owned(), now - Duration::minutes(1))
            .expect("mint recent");
        launch_contexts
            .mint("app", "new".to_owned(), now)
            .expect("mint new");
        assert_eq!(
            launch_contexts
                .store
                .write(|tx| tx.delete_launch_contexts_expired_by(now))
                .unwrap(),
            0,
            "the last mint already pruned the expired context"
        );
        assert!(consume(&launch_contexts, "recent", "app", now)
            .unwrap()
            .is_ok());
        assert_eq!(
            consume(&launch_contexts, "old", "app", now).unwrap(),
            Err(LaunchRefusal::Unknown),
            "a pruned launch reads as unknown"
        );
    }

    /// Each refusal is told apart, checking another client's launch first:
    /// its state is never told, and it stays consumable by its own client.
    #[test]
    fn a_refused_consume_says_why() {
        let store = FakeGrantStore::default();
        let launch_contexts = LaunchContexts::new(store);
        let now = Utc::now();
        let expired_at = now + LAUNCH_CONTEXT_TTL;
        launch_contexts
            .mint("app", "live".to_owned(), now)
            .expect("mint live");
        launch_contexts
            .mint("app", "used".to_owned(), now)
            .expect("mint used");
        consume(&launch_contexts, "used", "app", now)
            .unwrap()
            .expect("consume used");

        for (nonce, client_id, at, refusal) in [
            ("forged", "app", now, LaunchRefusal::Unknown),
            ("live", "other-app", now, LaunchRefusal::ForAnotherApp),
            ("used", "other-app", now, LaunchRefusal::ForAnotherApp),
            (
                "live",
                "other-app",
                expired_at,
                LaunchRefusal::ForAnotherApp,
            ),
            ("used", "app", now, LaunchRefusal::AlreadyUsed),
            ("live", "app", expired_at, LaunchRefusal::Expired),
        ] {
            assert_eq!(
                consume(&launch_contexts, nonce, client_id, at).unwrap(),
                Err(refusal),
                "{nonce} by {client_id}"
            );
        }
        assert!(
            consume(&launch_contexts, "live", "app", now)
                .unwrap()
                .is_ok(),
            "the refusals left the live launch consumable by its own client"
        );
    }
}
