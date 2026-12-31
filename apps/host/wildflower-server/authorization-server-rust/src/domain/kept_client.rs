//! [`KeptClient`] — a client the server keeps, and why: the registration
//! endpoint neither registers over nor deletes it. The Owner's list of
//! clients says which, so a reader can tell before an add or a remove is
//! refused.

use serde::Serialize;
use utoipa::ToSchema;

use crate::domain::client::Client;
use crate::domain::host_ensured_client::is_host_ensured_client;

/// Why the server keeps a client, named as the registration endpoint's
/// refusal names it; on the wire `server_defined` or `host_ensured`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub(crate) enum KeptClient {
    /// The server defines its registration
    /// ([`Client::is_registration_fixed`]): refused with
    /// `ServerDefinedClient`.
    ServerDefined,
    /// The host ensures it at every boot ([`is_host_ensured_client`]):
    /// refused with `HostEnsuredClient`.
    HostEnsured,
}

impl KeptClient {
    /// Why the server keeps `client`, or `None` for a client the registration
    /// endpoint registers over and deletes. Host-ensured goes first, as the
    /// endpoint refuses it first, before the row is read.
    pub(crate) fn of(client: &Client) -> Option<KeptClient> {
        if is_host_ensured_client(&client.client_id) {
            Some(KeptClient::HostEnsured)
        } else if client.is_registration_fixed() {
            Some(KeptClient::ServerDefined)
        } else {
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::client::RegistrationSource;
    use crate::domain::test_fake::client;
    use crate::{LAUNCHER_CLIENT_ID, WILDFLOWER_HOST_APP_CLIENT_ID};

    /// `client_id`'s fixture row, with its registration defined by `source`.
    fn row(client_id: &str, source: RegistrationSource) -> Client {
        Client {
            registration_source: source,
            ..client(client_id, &["openid"])
        }
    }

    /// A server-defined row is kept as server-defined and a host-ensured id
    /// as host-ensured, even on a server-defined row; a client trusted on
    /// first use under any other id is not kept.
    #[test]
    fn a_client_is_kept_as_the_registration_endpoint_refuses_it() {
        assert_eq!(
            KeptClient::of(&row(
                WILDFLOWER_HOST_APP_CLIENT_ID,
                RegistrationSource::ServerDefined
            )),
            Some(KeptClient::ServerDefined)
        );
        for source in [
            RegistrationSource::TrustedOnFirstUse,
            RegistrationSource::ServerDefined,
        ] {
            assert_eq!(
                KeptClient::of(&row(LAUNCHER_CLIENT_ID, source)),
                Some(KeptClient::HostEnsured),
                "{source}"
            );
        }
        assert_eq!(
            KeptClient::of(&row("catalog-app", RegistrationSource::TrustedOnFirstUse)),
            None
        );
    }
}
