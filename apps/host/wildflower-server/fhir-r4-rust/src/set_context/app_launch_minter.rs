//! [`AppLaunchMinter`] — the port `$set-context` mints its launch through.
//! The authorization server owns launch contexts: it records each one against
//! an OAuth client and consumes it, single-use, at the app's
//! `/oauth/authorize`. The host fills the port with an adapter over it, so
//! this crate never touches the authorization server's store.

/// Why no launch was minted for an app.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MintAppLaunchError {
    /// No OAuth client is registered for the app.
    NoClient,
    /// More than one OAuth client is registered for the app, so a launch
    /// can't be bound to one.
    SeveralClients,
    /// The launch couldn't be recorded.
    MinterFailed(String),
}

/// Mints a SMART App Launch for a HALO catalog app.
pub trait AppLaunchMinter: Send + Sync + 'static {
    /// Mint a launch for the OAuth client registered for `app_id`, the app's
    /// HALO catalog entry id (the client's `software_id`), binding the
    /// `Patient` whose id is `patient_id` when given, and return its `launch`
    /// value.
    ///
    /// # Errors
    ///
    /// [`MintAppLaunchError::NoClient`] or
    /// [`MintAppLaunchError::SeveralClients`] unless exactly one client is
    /// registered for `app_id`, and [`MintAppLaunchError::MinterFailed`] if
    /// the launch can't be recorded. Nothing is minted on any of them.
    fn mint_app_launch(
        &self,
        app_id: &str,
        patient_id: Option<&str>,
    ) -> Result<String, MintAppLaunchError>;
}
