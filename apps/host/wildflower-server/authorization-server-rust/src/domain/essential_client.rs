//! [`is_essential_client`] — the clients the Owner can't lose without being
//! stuck: the Wildflower host app's, which is how the Owner reaches the server
//! at all; the browser-session client, which is how a browser on the Owner's
//! device signs in as the Owner; and the two the host ensures
//! ([`is_host_ensured_client`]), the Launcher's and the Authorization app's,
//! which are how the Owner works in a browser. Disabling any of them would
//! leave the Owner no way in, so
//! [`ClientsUpdater`](crate::domain::capabilities::ClientsUpdater) refuses
//! to, and the "Trusted apps" list flags them `essential`.

use crate::domain::host_ensured_client::is_host_ensured_client;
use crate::{BROWSER_SESSION_CLIENT_ID, WILDFLOWER_HOST_APP_CLIENT_ID};

/// Whether `client_id` is one of the essential clients, which can't be
/// disabled: the host app's ([`WILDFLOWER_HOST_APP_CLIENT_ID`]), the
/// browser-session client ([`BROWSER_SESSION_CLIENT_ID`]), or one the host
/// ensures ([`is_host_ensured_client`]).
pub(crate) fn is_essential_client(client_id: &str) -> bool {
    client_id == WILDFLOWER_HOST_APP_CLIENT_ID
        || client_id == BROWSER_SESSION_CLIENT_ID
        || is_host_ensured_client(client_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The host app's, the browser-session, the Launcher's and the
    /// Authorization app's clients are essential; a lookalike id and any other
    /// client are not.
    #[test]
    fn only_the_owner_s_ways_in_are_essential() {
        for client_id in [
            WILDFLOWER_HOST_APP_CLIENT_ID,
            BROWSER_SESSION_CLIENT_ID,
            crate::LAUNCHER_CLIENT_ID,
            crate::AUTHORIZATION_APP_CLIENT_ID,
        ] {
            assert!(is_essential_client(client_id), "{client_id}");
        }
        assert!(!is_essential_client(&format!(
            "{WILDFLOWER_HOST_APP_CLIENT_ID}-2"
        )));
        assert!(!is_essential_client("ohif-viewer"));
    }
}
