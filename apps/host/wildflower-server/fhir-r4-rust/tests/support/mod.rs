//! What the integration tests share.

use wildflowerhealthio_fhir_r4::{AppLaunchMinter, MintAppLaunchError};

/// An [`AppLaunchMinter`] for a server with no app registered: every
/// `$set-context` launch is refused for want of a client.
pub struct NoRegisteredApps;

impl AppLaunchMinter for NoRegisteredApps {
    fn mint_app_launch(
        &self,
        _app_id: &str,
        _patient_id: Option<&str>,
    ) -> Result<String, MintAppLaunchError> {
        Err(MintAppLaunchError::NoClient)
    }
}
