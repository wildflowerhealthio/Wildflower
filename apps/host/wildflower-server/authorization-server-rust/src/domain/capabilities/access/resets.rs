//! Reset capability — behind `POST /authorization/resets`: start the server's
//! access over, at one of the two depths [`AccessReset`] names. One
//! capability for both resets, gated by every scope its parts are gated by
//! one at a time: `wildflower/Grant.d` (revoke a grant), `wildflower/Token.d`
//! (sign a client out), `wildflower/BrowserSession.d` (end a browser's
//! session) and `wildflower/Client.d` (delete a client). An Owner's token
//! covers them, and so do the Authorization app's scopes.

use std::sync::Arc;

use chrono::{DateTime, Utc};

use wildflowerhealthio_scopes::{Permission, Scope, WildflowerResource};

use crate::domain::access_reset::AccessReset;
use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::client::Client;
use crate::domain::grant_store::{
    AuthorizationCodesTx as _, AuthorizationRequestsTx as _, BrowserSessionsTx as _, ClientsTx,
    GrantsTx as _, LaunchContextsTx as _, RefreshTokensTx as _,
};
use crate::domain::host_ensured_client::HostEnsuredApps;
use crate::domain::GrantStore;
use crate::ports::{OwnerApproval, Revocation};
use crate::BROWSER_SESSION_CLIENT_ID;

/// The scopes gating [`AccessResetter`]: `wildflower/Grant.d`,
/// `wildflower/Token.d`, `wildflower/BrowserSession.d` and
/// `wildflower/Client.d`, every one required.
pub(crate) fn access_resetter_scopes() -> Vec<Scope> {
    vec![
        Scope::wildflower(WildflowerResource::Grant, Permission::DELETE),
        Scope::wildflower(WildflowerResource::Token, Permission::DELETE),
        Scope::wildflower(WildflowerResource::BrowserSession, Permission::DELETE),
        Scope::wildflower(WildflowerResource::Client, Permission::DELETE),
    ]
}

/// Start the server's access over — `POST /authorization/resets`.
pub(crate) struct AccessResetter<S: GrantStore> {
    /// The store every grant, request, session and client is in.
    store: S,
    /// The revocation store, whose per-subject epochs end every live access
    /// token.
    revocation: Arc<dyn Revocation>,
    /// The port that republishes the Owner prompt once the pending requests
    /// are gone.
    owner_approval: Arc<dyn OwnerApproval>,
    /// The apps the host is configured with, which
    /// [`AccessReset::ApprovalsAndApps`] sets the host-ensured clients back
    /// to, as boot does.
    host_ensured_apps: Arc<HostEnsuredApps>,
}

impl<S: GrantStore> AccessResetter<S> {
    /// Build the resetter over a store handle, the revocation port, the
    /// republish port and the host-ensured apps, all lifted from the state.
    pub(crate) fn new(
        store: S,
        revocation: Arc<dyn Revocation>,
        owner_approval: Arc<dyn OwnerApproval>,
        host_ensured_apps: Arc<HostEnsuredApps>,
    ) -> Self {
        AccessResetter {
            store,
            revocation,
            owner_approval,
            host_ensured_apps,
        }
    }

    /// Carry out `reset` at `now`, keeping `caller_sid`'s browser session.
    ///
    /// Ordered as deleting one client is
    /// ([`ClientsDeleter::delete`](super::ClientsDeleter::delete)), for every
    /// client at once:
    ///
    /// 1. move each client's revocation epoch, killing its live access
    ///    tokens: all but the browser-session client's, whose tokens are the
    ///    session cookies and end with their sessions' rows;
    /// 2. in one write scope, everything in the table in [`AccessReset`]:
    ///    delete every grant, authorization code, request of every flow and
    ///    launch context, expire every client's refresh-token families,
    ///    revoke every live browser session but `caller_sid`'s and forget what
    ///    each went on past the limited page for; for
    ///    [`AccessReset::ApprovalsAndApps`], delete every client the reset
    ///    [`removes`](AccessReset::removes) and define the host-ensured ones
    ///    again ([`HostEnsuredApps::define_clients`]);
    /// 3. republish the Owner prompt, which may have named a deleted request;
    /// 4. move the epochs of every client the write saw again, for a token an
    ///    exchange that committed between the first move and the write minted
    ///    after it.
    ///
    /// A failure before the write commits changes nothing but the epochs,
    /// and a retry finishes the reset.
    ///
    /// # Errors
    ///
    /// A store or revocation-store failure, after which the reset can be
    /// retried.
    pub(crate) fn reset(
        &self,
        reset: AccessReset,
        caller_sid: Option<&str>,
        now: DateTime<Utc>,
    ) -> Result<(), AuthorizationServerError> {
        let clients = self.store.read(|tx| tx.list_clients())?;
        self.revoke_live_access_tokens(&clients)?;
        let clients = self
            .store
            .write(|tx| -> Result<_, AuthorizationServerError> {
                let clients = tx.list_clients()?;
                for grant in tx.all_grants()? {
                    tx.delete_authorization_code_grant(grant.id())?;
                    tx.delete_device_grant(grant.id())?;
                }
                tx.delete_every_authorization_code()?;
                tx.delete_every_request()?;
                tx.delete_every_launch_context()?;
                for client in &clients {
                    tx.expire_refresh_token_families_for_client(&client.client_id, now)?;
                }
                for session in tx.live_browser_sessions(now)? {
                    tx.forget_session_shortfall_acknowledgements(&session.sid)?;
                    if caller_sid != Some(session.sid.as_str()) {
                        tx.revoke_browser_session(&session.sid, now)?;
                    }
                }
                if reset == AccessReset::ApprovalsAndApps {
                    for client in clients.iter().filter(|client| reset.removes(client)) {
                        tx.delete_client(&client.client_id)?;
                    }
                    self.host_ensured_apps.define_clients(tx)?;
                }
                Ok(clients)
            })?;
        self.owner_approval.republish_active();
        self.revoke_live_access_tokens(&clients)
    }

    /// Move the revocation epoch of every one of `clients` but the
    /// browser-session client to now.
    fn revoke_live_access_tokens(
        &self,
        clients: &[Client],
    ) -> Result<(), AuthorizationServerError> {
        clients
            .iter()
            .filter(|client| client.client_id != BROWSER_SESSION_CLIENT_ID)
            .try_for_each(|client| {
                self.revocation
                    .revoke_subject_as_of_now(&client.client_id)
                    .map_err(|e| {
                        AuthorizationServerError::infrastructure(
                            "revoke_subject_as_of_now failed",
                            e,
                        )
                    })
            })
    }
}
