//! Pure builders for the OAuth authorization-code **client callback URLs** — the
//! `redirect_uri` the user-agent is sent back to once the flow resolves, with the
//! success (`code` + `state`) or failure (`error` + `error_description` +
//! `state`) query appended (RFC 6749 §4.1.2 / §4.1.2.1), and then `iss`, the
//! server's origin, naming the server that answered (RFC 9207). The issuer is
//! the server's own, the `iss` its tokens carry, and never read from the
//! request.
//!
//! Pure `Url` string-building with no axum, store, or HTTP coupling, so both the
//! `/oauth` route surface and the Owner consent `action`
//! can hand back the *same* callback URL without either reaching into the other —
//! the consent action returns the URL it builds here, and the handler just renders
//! it.

use url::{Host, Url};

use crate::domain::authorize_refusal::AuthorizeRefusal;
use crate::domain::oauth_error_code::OAuthErrorCode;

/// A presented `redirect_uri`, parsed: a well-formed http or https URL (RFC
/// 6749 §4.1.2.1), the rule `/oauth/authorize` and the registration endpoint
/// both hold a redirect to.
///
/// # Errors
///
/// [`AuthorizeRefusal::InvalidRedirectUri`] when it doesn't parse as a URL,
/// [`AuthorizeRefusal::InvalidScheme`] when its scheme is neither.
pub(crate) fn parse_redirect_uri(redirect_uri: &str) -> Result<Url, AuthorizeRefusal> {
    let parsed = Url::parse(redirect_uri).map_err(|_| AuthorizeRefusal::InvalidRedirectUri)?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err(AuthorizeRefusal::InvalidScheme);
    }
    Ok(parsed)
}

/// Whether `redirect_uri` keeps a code off the network in the clear: an
/// `https` URL, or an `http` one whose host is a loopback host (`localhost`,
/// an address in `127.0.0.0/8`, or `[::1]`), where the code never leaves the
/// device (RFC 8252 §7.3). The registration endpoint holds a redirect to it,
/// as RFC 7591 §5 requires.
pub(crate) fn is_https_or_loopback(redirect_uri: &Url) -> bool {
    match redirect_uri.scheme() {
        "https" => true,
        "http" => match redirect_uri.host() {
            Some(Host::Domain(domain)) => domain.eq_ignore_ascii_case("localhost"),
            Some(Host::Ipv4(address)) => address.is_loopback(),
            Some(Host::Ipv6(address)) => address.is_loopback(),
            None => false,
        },
        _ => false,
    }
}

/// Build the URL that closes the authorization-code flow by redirecting the
/// user-agent back to the client's already-parsed `redirect_uri` with `code`,
/// `state` and `iss`, the server's origin `issuer`, appended.
pub(crate) fn build_client_redirect_url(
    issuer: &str,
    redirect_uri: &Url,
    code: &str,
    client_state: &str,
) -> String {
    let mut url = redirect_uri.clone();
    url.query_pairs_mut()
        .append_pair("code", code)
        .append_pair("state", client_state)
        .append_pair("iss", issuer);
    url.to_string()
}

/// The `error_description` for a request, from a client with a fixed
/// (server-defined) registration, for scopes outside that registration
/// (`invalid_scope`).
pub(crate) const SCOPES_NOT_REGISTERED_DESCRIPTION: &str =
    "The app asked for access it isn't registered for.";

/// The `error_description` for a request whose browser session was revoked
/// before its code was issued (`access_denied`).
pub(crate) const BROWSER_SIGNED_OUT_DESCRIPTION: &str =
    "This browser was signed out before the sign-in finished.";

/// The `error_description` for a request the Owner declined (`access_denied`).
/// The status poll sends it for every denial, since it can't tell a decline
/// from a revoked browser session.
pub(crate) const REQUEST_DECLINED_DESCRIPTION: &str = "The request was declined.";

/// Build the URL that closes the authorization-code flow with a failure by
/// redirecting the user-agent back to the client's already-parsed
/// `redirect_uri` with `error`, `error_description`, `state` and `iss`, the
/// server's origin `issuer`, appended, in that order (RFC 6749 §4.1.2.1,
/// RFC 9207). `description` is one of the fixed sentences
/// ([`AuthorizeRefusal::description`] or this module's consts), never request
/// input.
///
/// [`AuthorizeRefusal::description`]: crate::domain::authorize_refusal::AuthorizeRefusal::description
pub(crate) fn build_client_error_redirect_url(
    issuer: &str,
    redirect_uri: &Url,
    error: OAuthErrorCode,
    description: &str,
    client_state: &str,
) -> String {
    let mut url = redirect_uri.clone();
    url.query_pairs_mut()
        .append_pair("error", error.as_ref())
        .append_pair("error_description", description)
        .append_pair("state", client_state)
        .append_pair("iss", issuer);
    url.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `https` to any host passes; `http` passes only to `localhost`, an
    /// address in `127.0.0.0/8` or `[::1]`, on any port and path; any other
    /// `http` host, a lookalike of `localhost` included, and any other scheme
    /// do not.
    #[test]
    fn only_https_or_loopback_http_passes() {
        for passing in [
            "https://app.example/cb",
            "https://192.168.1.20/cb",
            "http://localhost/cb",
            "http://LOCALHOST:5173/",
            "http://127.0.0.1:8080/cb",
            "http://127.200.3.4/cb",
            "http://[::1]:3000/cb",
        ] {
            let url = Url::parse(passing).expect("a URL");
            assert!(is_https_or_loopback(&url), "{passing}");
        }
        for refused in [
            "http://app.example/cb",
            "http://192.168.1.20/cb",
            "http://10.0.0.1/cb",
            "http://128.0.0.1/cb",
            "http://[::2]/cb",
            "http://localhost.example/cb",
            "http://mylocalhost/cb",
            "ftp://localhost/cb",
        ] {
            let url = Url::parse(refused).expect("a URL");
            assert!(!is_https_or_loopback(&url), "{refused}");
        }
    }

    /// The issuer every callback here names.
    const ISSUER: &str = "https://ruth.wildflowerhealth.io";

    /// A success callback is the redirect with `code`, `state` and then `iss`
    /// appended.
    #[test]
    fn success_redirect_appends_code_state_and_issuer() {
        let redirect = Url::parse("https://client.example/cb").unwrap();
        let url = build_client_redirect_url(ISSUER, &redirect, "the-code", "the-state");
        assert_eq!(
            url,
            "https://client.example/cb?code=the-code&state=the-state\
             &iss=https%3A%2F%2Fruth.wildflowerhealth.io"
        );
    }

    /// A redirect's own query is kept, with `code`, `state` and `iss` after it.
    #[test]
    fn success_redirect_preserves_existing_query() {
        let redirect = Url::parse("https://client.example/cb?keep=1").unwrap();
        let url = build_client_redirect_url(ISSUER, &redirect, "c", "s");
        assert_eq!(
            url,
            "https://client.example/cb?keep=1&code=c&state=s\
             &iss=https%3A%2F%2Fruth.wildflowerhealth.io"
        );
    }

    /// A failure callback appends `error`, `error_description`, `state` and
    /// `iss`, in that order.
    #[test]
    fn error_redirect_appends_error_description_state_and_issuer_in_order() {
        let redirect = Url::parse("https://client.example/cb").unwrap();
        let url = build_client_error_redirect_url(
            ISSUER,
            &redirect,
            OAuthErrorCode::AccessDenied,
            REQUEST_DECLINED_DESCRIPTION,
            "the-state",
        );
        assert_eq!(
            url,
            "https://client.example/cb?error=access_denied\
             &error_description=The+request+was+declined.&state=the-state\
             &iss=https%3A%2F%2Fruth.wildflowerhealth.io"
        );
    }

    /// A redirect's own query is kept ahead of the failure parameters, and the
    /// description is form-encoded.
    #[test]
    fn error_redirect_preserves_existing_query() {
        let redirect = Url::parse("https://client.example/cb?keep=1").unwrap();
        let url = build_client_error_redirect_url(
            ISSUER,
            &redirect,
            OAuthErrorCode::InvalidRequest,
            "This launch isn't recognized. Open the app again.",
            "s",
        );
        assert_eq!(
            url,
            "https://client.example/cb?keep=1&error=invalid_request\
             &error_description=This+launch+isn%27t+recognized.+Open+the+app+again.&state=s\
             &iss=https%3A%2F%2Fruth.wildflowerhealth.io"
        );
    }
}
