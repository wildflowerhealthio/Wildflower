//! The host's [`wildflowerhealthio_fhir_r4::SoftwareIdLaunchMinter`], backed
//! by the authorization server's launch contexts.

use wildflowerhealthio_authorization_server::domain::launch_context::SoftwareIdRefusal;
use wildflowerhealthio_fhir_r4::{SoftwareIdLaunchMinter, SoftwareIdLaunchRefusal};

/// The host's [`SoftwareIdLaunchMinter`]: mints each `$set-context` launch
/// through the authorization server's
/// [`wildflowerhealthio_authorization_server::LaunchContextMinter`], for the
/// client registered under the `software_id`, binding the patient
/// `$set-context` named, so the app's
/// `/oauth/authorize` can consume it.
pub(crate) struct AuthorizationServerSoftwareIdLaunchMinter {
    pub(crate) launch_context_minter: wildflowerhealthio_authorization_server::LaunchContextMinter,
}

impl SoftwareIdLaunchMinter for AuthorizationServerSoftwareIdLaunchMinter {
    fn mint_launch_for_software_id(
        &self,
        software_id: &str,
        patient: Option<&str>,
    ) -> Result<String, SoftwareIdLaunchRefusal> {
        match self
            .launch_context_minter
            .mint_for_software_id(software_id, patient)
        {
            Ok(Ok(launch)) => Ok(launch),
            Ok(Err(SoftwareIdRefusal::NoClient)) => Err(SoftwareIdLaunchRefusal::NoClient),
            Ok(Err(SoftwareIdRefusal::SeveralClients)) => {
                Err(SoftwareIdLaunchRefusal::SeveralClients)
            }
            Ok(Err(SoftwareIdRefusal::ClientDisabled)) => {
                Err(SoftwareIdLaunchRefusal::ClientDisabled)
            }
            Err(error) => Err(SoftwareIdLaunchRefusal::NotRecorded(format!(
                "{:#}",
                anyhow::Error::from(error)
            ))),
        }
    }
}
