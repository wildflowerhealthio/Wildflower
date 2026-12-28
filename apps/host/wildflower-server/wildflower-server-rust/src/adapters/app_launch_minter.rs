//! The host's [`wildflowerhealthio_fhir_r4::AppLaunchMinter`], backed by the
//! authorization server's launch contexts.

use wildflowerhealthio_authorization_server::domain::launch_context::SoftwareIdRefusal;
use wildflowerhealthio_fhir_r4::{AppLaunchMinter, MintAppLaunchError};

/// The host's [`AppLaunchMinter`]: mints each `$set-context` launch through
/// the authorization server's
/// [`wildflowerhealthio_authorization_server::LaunchContextMinter`], for the
/// client whose `software_id` is the app's catalog id, so the app's
/// `/oauth/authorize` can consume it.
pub(crate) struct AuthorizationServerAppLaunchMinter {
    pub(crate) launch_context_minter: wildflowerhealthio_authorization_server::LaunchContextMinter,
}

impl AppLaunchMinter for AuthorizationServerAppLaunchMinter {
    fn mint_app_launch(
        &self,
        app_id: &str,
        patient_id: Option<&str>,
    ) -> Result<String, MintAppLaunchError> {
        match self
            .launch_context_minter
            .mint_for_software_id(app_id, patient_id)
        {
            Ok(Ok(launch)) => Ok(launch),
            Ok(Err(SoftwareIdRefusal::NoClient)) => Err(MintAppLaunchError::NoClient),
            Ok(Err(SoftwareIdRefusal::SeveralClients)) => Err(MintAppLaunchError::SeveralClients),
            Err(error) => Err(MintAppLaunchError::MinterFailed(format!(
                "{:#}",
                anyhow::Error::from(error)
            ))),
        }
    }
}
