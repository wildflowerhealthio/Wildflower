//! [`AccessReset`] — the Owner starting the server's access over. There are
//! two, and the second is the first and more:
//!
//! | | Approvals | Approvals and apps |
//! |---|---|---|
//! | every standing grant (apps' and devices') | deleted | deleted |
//! | every access token and refresh-token family | ended | ended |
//! | every pending request, code and launch | deleted | deleted |
//! | every browser session but the caller's | revoked | revoked |
//! | limited-page acknowledgements | forgotten | forgotten |
//! | a client the server keeps ([`KeptClient`]) | untouched | host-ensured ones set back to their definition |
//! | any other client | untouched, as widened | deleted |
//!
//! What a reset never touches: the signing keys, the FHIR records (the
//! launcher's home screen among them), and the host's record of the server.
//!
//! What holds afterwards:
//!
//! - Nothing issued before the reset can be used or refreshed, the caller's
//!   own bearer included: the app that asked signs in again.
//! - The caller's browser session is live, so the browser that asked is the
//!   one that can approve that sign-in. A caller under no browser session
//!   leaves none live.
//! - The Owner is never locked out: the host mints its sign-in codes in
//!   process, and boot ensures the Launcher's and the Authorization app's
//!   clients.
//! - After [`AccessReset::ApprovalsAndApps`] the client list is what a new
//!   server's is, less the two apps migration `0059` sets up once (the App
//!   Catalog and Server Docs), which the launcher's Restore brings back.
//!
//! [`AccessResetter`](crate::domain::capabilities::access::resets::AccessResetter)
//! carries a reset out.

use serde::Deserialize;
use utoipa::ToSchema;

use crate::domain::client::Client;
use crate::domain::kept_client::KeptClient;

/// How far a reset goes; on the wire `approvals` or `approvals_and_apps`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub(crate) enum AccessReset {
    /// Forget every approval and sign everything out. Every app stays set
    /// up, and asks the Owner again at its next sign-in.
    Approvals,
    /// [`Approvals`](Self::Approvals), and remove every app the server
    /// doesn't keep.
    ApprovalsAndApps,
}

impl AccessReset {
    /// Whether the reset deletes `client`'s row: only
    /// [`ApprovalsAndApps`](Self::ApprovalsAndApps) does, and only for a
    /// client the server doesn't keep.
    pub(crate) fn removes(self, client: &Client) -> bool {
        self == AccessReset::ApprovalsAndApps && KeptClient::of(client).is_none()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::client::RegistrationSource;
    use crate::domain::test_fake::client;
    use crate::{LAUNCHER_CLIENT_ID, WILDFLOWER_HOST_APP_CLIENT_ID};

    /// Resetting the approvals removes no client; resetting the apps too
    /// removes only a client the server doesn't keep, not a server-defined
    /// one or one the host ensures.
    #[test]
    fn only_resetting_the_apps_removes_a_client_and_only_one_the_server_doesn_t_keep() {
        let server_defined = Client {
            registration_source: RegistrationSource::ServerDefined,
            ..client(WILDFLOWER_HOST_APP_CLIENT_ID, &["openid"])
        };
        let host_ensured = client(LAUNCHER_CLIENT_ID, &["openid"]);
        let added = client("catalog-app", &["openid"]);
        for (reset, row, removed) in [
            (AccessReset::Approvals, &server_defined, false),
            (AccessReset::Approvals, &host_ensured, false),
            (AccessReset::Approvals, &added, false),
            (AccessReset::ApprovalsAndApps, &server_defined, false),
            (AccessReset::ApprovalsAndApps, &host_ensured, false),
            (AccessReset::ApprovalsAndApps, &added, true),
        ] {
            assert_eq!(reset.removes(row), removed, "{reset:?} {}", row.client_id);
        }
    }
}
