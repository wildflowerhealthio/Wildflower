//! [`is_host_ensured_client`] — the clients the host ensures at every boot:
//! the Launcher's and the Wildflower Authorization app's, the Owner's way in
//! from a browser. Boot-time seeding gives each the registration of the app
//! the server is configured with, and the registration endpoint can't
//! register over or delete either, so no holder of a `wildflower/Client.*`
//! scope can take them away. Unlike a server-defined client, each is trusted
//! on first use: a copy of the app served at another address, such as a PR
//! preview, still reaches the Owner with a warning.

use crate::{AUTHORIZATION_APP_CLIENT_ID, LAUNCHER_CLIENT_ID};

/// Whether `client_id` is one the host ensures: the Launcher's
/// ([`LAUNCHER_CLIENT_ID`]) or the Authorization app's
/// ([`AUTHORIZATION_APP_CLIENT_ID`]).
pub(crate) fn is_host_ensured_client(client_id: &str) -> bool {
    client_id == LAUNCHER_CLIENT_ID || client_id == AUTHORIZATION_APP_CLIENT_ID
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The Launcher's and the Authorization app's clients are ensured; a
    /// lookalike id, an essential client and any other client are not.
    #[test]
    fn only_the_launcher_s_and_the_authorization_app_s_clients_are_ensured() {
        assert!(is_host_ensured_client(LAUNCHER_CLIENT_ID));
        assert!(is_host_ensured_client(AUTHORIZATION_APP_CLIENT_ID));
        assert!(!is_host_ensured_client(&format!("{LAUNCHER_CLIENT_ID}-2")));
        assert!(!is_host_ensured_client(
            crate::WILDFLOWER_HOST_APP_CLIENT_ID
        ));
        assert!(!is_host_ensured_client("ohif-viewer"));
    }
}
