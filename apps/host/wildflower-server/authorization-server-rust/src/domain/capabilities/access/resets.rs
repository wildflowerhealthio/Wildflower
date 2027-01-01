//! SKETCH, not compiled and not yet a module of the crate.
//!
//! Reset capability — behind `POST /authorization/resets`. One capability for
//! both resets, gated by every scope its parts are gated by one at a time:
//! `wildflower/Grant.d` (revoke a grant), `wildflower/Token.d` (sign a client
//! out), `wildflower/BrowserSession.d` (end a browser's session) and
//! `wildflower/Client.d` (delete a client). An Owner's token covers them.
//! The Authorization app's scopes gain `wildflower/Client.d` for it.

/// The scopes gating [`AccessResetter`].
pub(crate) fn access_resetter_scopes() -> Vec<Scope>;

/// Start the server's access over.
pub(crate) struct AccessResetter<S: GrantStore> {
    store: S,
    revocation: Arc<dyn Revocation>,
    owner_approval: Arc<dyn OwnerApproval>,
    /// The apps the host is configured with, which
    /// [`AccessReset::ApprovalsAndApps`] sets the host-ensured clients back
    /// to, as boot does.
    host_ensured_apps: HostEnsuredApps,
}

impl<S: GrantStore> AccessResetter<S> {
    /// Carry out `reset` at `now`, keeping `caller_sid`'s browser session.
    ///
    /// Ordered as deleting one client is
    /// ([`ClientsDeleter::delete`](super::ClientsDeleter::delete)), for every
    /// client at once: move each client's revocation epoch (all but the
    /// browser-session client's, whose tokens are the session cookies and
    /// end with their rows), then one write scope for everything in the
    /// table in [`AccessReset`], then republish the Owner prompt and move
    /// the epochs again. A failure before the write commits changes nothing
    /// but the epochs, and a retry finishes it.
    pub(crate) fn reset(
        &self,
        reset: AccessReset,
        caller_sid: Option<&str>,
        now: DateTime<Utc>,
    ) -> Result<(), AuthorizationServerError>;
}
