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
