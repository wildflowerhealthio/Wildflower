//! [`SoftwareIdLaunchMinter`] — the port `$set-context` mints its launch
//! through. The authorization server owns launch contexts: it records each
//! one against an OAuth client and consumes it, single-use, at the app's
//! `/oauth/authorize`. The host fills the port with an adapter over it, so
//! this crate never touches the authorization server's store.

/// Why no launch was minted for the client registered under a
/// `software_id`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SoftwareIdLaunchRefusal {
    /// No OAuth client is registered under the `software_id`.
    NoClient,
    /// More than one OAuth client is registered under the `software_id`, so a
    /// launch can't be bound to one. Registration refuses this; only a store
    /// written some other way holds it.
    SeveralClients,
    /// The one OAuth client registered under the `software_id` is disabled.
    ClientDisabled,
    /// The launch wasn't recorded: the store failed, as this says.
    NotRecorded(String),
}

/// Mints a SMART App Launch for the OAuth client registered under a
/// `software_id`, the app's HALO catalog entry id.
pub trait SoftwareIdLaunchMinter: Send + Sync + 'static {
    /// Mint a launch for the one OAuth client registered under
    /// `software_id`, binding `patient` when given, and return its `launch`
    /// value. `patient` is a bare `Patient` id (`pat-1`), which `$set-context`
    /// has read from a reference to a patient on this server.
    ///
    /// # Errors
    ///
    /// A [`SoftwareIdLaunchRefusal`] unless exactly one client is registered
    /// under `software_id`, it isn't disabled, and the launch is recorded.
    /// Nothing is minted on any of them.
    fn mint_launch_for_software_id(
        &self,
        software_id: &str,
        patient: Option<&str>,
    ) -> Result<String, SoftwareIdLaunchRefusal>;
}
