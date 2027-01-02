//! [`AccessReset`] — the Owner starting the server's access over. There are
//! two, and the second is the first and more:
//!
//! | | Approvals | Approvals and apps |
//! |---|---|---|
//! | every standing grant (apps' and devices') | deleted | deleted |
//! | every access token and refresh-token family issued to a client | ended | ended |
//! | every pending request, code and launch | deleted | deleted |
//! | every browser session but the caller's | revoked | revoked |
//! | limited-page acknowledgements | forgotten | forgotten |
//! | the caller's browser session | kept, with what it holds | kept, with what it holds |
//! | a client the server keeps ([`KeptClient`]) | untouched | host-ensured ones set back to their definition |
//! | any other client | untouched, as widened | deleted |
//!
//! What a reset never touches: the signing keys, the FHIR records (the
//! launcher's home screen among them), and the host's record of the server.
//!
//! What holds afterwards:
//!
//! - No bearer issued to a client before the reset can be used or refreshed,
//!   the caller's own included: the app that asked signs in again. This
//!   covers every bearer whose client the server holds, which is every one:
//!   a token is only ever minted to a stored client or to the browser-session
//!   client, whose tokens are the session cookies.
//! - The caller's browser session is kept with everything it holds, so a
//!   caller presenting that session's cookie as its bearer keeps working, and
//!   the browser that asked is the one that can approve the app's sign-in. A
//!   caller under no browser session leaves none live.
//! - The Owner is never locked out: the host mints its sign-in codes in
//!   process, and one it minted in the last minute still signs a browser on
//!   the server's device in, as one redeemed just before the reset leaves
//!   its browser signed in; boot ensures the Launcher's and the
//!   Authorization app's clients.
//! - After [`AccessReset::ApprovalsAndApps`] the client list is the clients
//!   the server keeps: every other app set up on the server is removed,
//!   whether the Owner added it or it came with the server. The App Catalog
//!   and Server Docs come back from the launcher's Restore; any other app is
//!   added again from the App Catalog. One that signs in through the
//!   authorization-code flow can instead ask the Owner as a new app the next
//!   time it signs in; one that signs in by device code is refused
//!   (`401 invalid_client`) until it is registered again.
//! - One thing can outlive [`AccessReset::ApprovalsAndApps`], accepted: if
//!   the second round of epoch moves fails for an app the reset removed, no
//!   retry moves that epoch again, and an access token issued to the app
//!   between the first round and the write keeps working until it expires,
//!   at most 15 minutes, unless it was minted under a browser session the
//!   reset revoked. The reset answers an error then, not `204`.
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
