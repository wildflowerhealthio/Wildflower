//! The registration endpoint (RFC 7591), as an axum extractor. A registration
//! route names a client's configuration endpoint through it rather than
//! reaching into the state for the server's origin.

use std::sync::Arc;

use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use percent_encoding::{utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};

use crate::http::state::AuthorizationServerState;

/// Where the registration endpoint is served, under the server's origin.
const REGISTRATION_ENDPOINT_PATH: &str = "/authorization/register";

/// What a `client_id` keeps unencoded as a path segment: RFC 3986's
/// unreserved characters.
const UNRESERVED: &AsciiSet = &NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'.')
    .remove(b'_')
    .remove(b'~');

/// This server's registration endpoint, `{origin}/authorization/register`.
pub(crate) struct RegistrationEndpoint {
    /// The server's bare origin, copied from the router state.
    server_origin: Arc<str>,
}

impl RegistrationEndpoint {
    /// RFC 7592's `registration_client_uri` for `client_id`: the registration
    /// endpoint with the id as one more path segment, percent-encoded.
    pub(crate) fn registration_client_uri(&self, client_id: &str) -> String {
        format!(
            "{}{REGISTRATION_ENDPOINT_PATH}/{}",
            self.server_origin,
            utf8_percent_encode(client_id, UNRESERVED)
        )
    }
}

impl FromRequestParts<Arc<AuthorizationServerState>> for RegistrationEndpoint {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(
        _parts: &mut Parts,
        state: &Arc<AuthorizationServerState>,
    ) -> Result<Self, Self::Rejection> {
        Ok(Self {
            server_origin: state.server_origin.clone(),
        })
    }
}
