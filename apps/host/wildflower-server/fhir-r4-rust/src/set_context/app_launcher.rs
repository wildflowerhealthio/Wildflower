//! Who may mint a launch through `$set-context`: the [`AppLauncher`]
//! capability, the state it is built from, and the `403` an under-scoped
//! caller gets.

use std::sync::Arc;

use axum::response::{IntoResponse, Response};
use wildflowerhealthio_scope_capabilities::{
    insufficient_scope, FixedScopeCapability, MissingScopes, ScopeClaims,
};
use wildflowerhealthio_scopes::Scope;

use super::requested_launch::RequestedLaunch;
use super::software_id_launch_minter::{SoftwareIdLaunchMinter, SoftwareIdLaunchRefusal};

/// State threaded to the `$set-context` handler, which reaches it only
/// through [`AppLauncher`].
#[derive(Clone)]
pub(crate) struct SetContextState {
    /// Mints each launch.
    pub software_id_launch_minter: Arc<dyn SoftwareIdLaunchMinter>,
}

/// Mint a launch: `Scoped<AppLauncher>` in the `$set-context` handler, gated
/// by the `wildflower/launch` umbrella, the scope `POST /apps/{id}` takes. It
/// is a known scope, so the `wildflower/*` resource wildcard doesn't cover it.
pub(crate) struct AppLauncher {
    software_id_launch_minter: Arc<dyn SoftwareIdLaunchMinter>,
}

impl FixedScopeCapability for AppLauncher {
    type State = SetContextState;
    type Claims = ScopeClaims;
    type Error = InsufficientScope;

    fn required_scopes() -> Vec<Scope> {
        vec![Scope::any_scoped_app_launch()]
    }

    fn build(state: SetContextState) -> Self {
        AppLauncher {
            software_id_launch_minter: state.software_id_launch_minter,
        }
    }
}

impl AppLauncher {
    /// Mint the launch `requested` asks for, and return its `launch` value.
    pub(super) fn mint(
        &self,
        requested: &RequestedLaunch,
    ) -> Result<String, SoftwareIdLaunchRefusal> {
        self.software_id_launch_minter
            .mint_launch_for_software_id(&requested.software_id)
    }
}

/// The `403` for a token that doesn't cover `wildflower/launch`: the shared
/// body naming the missing scope, and nothing about the request.
pub(crate) struct InsufficientScope(MissingScopes);

impl From<MissingScopes> for InsufficientScope {
    fn from(missing_scopes: MissingScopes) -> Self {
        InsufficientScope(missing_scopes)
    }
}

impl IntoResponse for InsufficientScope {
    fn into_response(self) -> Response {
        insufficient_scope(self.0.into_rendered())
    }
}
