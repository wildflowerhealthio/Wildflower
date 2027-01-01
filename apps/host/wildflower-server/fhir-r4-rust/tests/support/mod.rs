//! What the integration tests share.

use wildflowerhealthio_fhir_r4::{SoftwareIdLaunchMinter, SoftwareIdLaunchRefusal};

/// An [`SoftwareIdLaunchMinter`] for a server with no client registered: every
/// `$set-context` launch is refused for want of a client.
pub struct NoRegisteredApps;

impl SoftwareIdLaunchMinter for NoRegisteredApps {
    fn mint_launch_for_software_id(
        &self,
        _software_id: &str,
        _patient: Option<&str>,
    ) -> Result<String, SoftwareIdLaunchRefusal> {
        Err(SoftwareIdLaunchRefusal::NoClient)
    }
}
