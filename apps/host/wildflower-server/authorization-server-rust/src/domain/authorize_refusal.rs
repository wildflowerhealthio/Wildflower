//! [`AuthorizeRefusal`] — why `/oauth/authorize` refused a request. RFC 6749
//! §4.1.2.1 allows redirecting an error only to a validated `redirect_uri`:
//! once the redirect is trusted, a refusal goes back to the client with
//! [`AuthorizeRefusal::description`] as its `error_description`; before that
//! point, or for a redirect nobody has vouched for, it renders as a local page
//! with the same sentence as its body. The HTML rendering lives in
//! `http::errors`; this is the vocabulary.

/// Why `/oauth/authorize` refused a request: shown on the local page, or sent
/// back to a trusted redirect as the `error_description`. Its audience is the
/// person at the browser, or the app once its redirect is trusted. The local
/// page is titled for the refusal, with [`Self::description`] as its body.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(test, derive(strum::EnumIter))]
pub enum AuthorizeRefusal {
    /// The `redirect_uri` is not a well-formed URL, so there is nowhere
    /// trusted to send the refusal.
    InvalidRedirectUri,
    /// The `redirect_uri` is not `http` or `https`.
    InvalidScheme,
    /// The `client_id` names no client and is not one a client can be
    /// registered under
    /// ([`is_registrable_client_id`](crate::domain::client::registration::is_registrable_client_id)),
    /// so the request can't go to the Owner as a new app.
    InvalidClientId,
    /// The request comes from a client the Owner has disabled.
    DisabledClient,
    /// The `redirect_uri` is not on a server-defined registration. A client
    /// trusted on first use is never refused for this: its new redirect goes
    /// to the Owner instead.
    RedirectUriNotAllowed,
    /// `response_type` is not `code`.
    UnsupportedResponseType,
    /// `code_challenge_method` is not `S256`.
    UnsupportedCodeChallengeMethod,
    /// `code_challenge` is not a well-formed S256 challenge.
    InvalidCodeChallenge,
    /// `launch` names no launch this client may see: never minted, pruned
    /// after expiring, or another app's, which reads exactly like one that
    /// doesn't exist.
    LaunchUnknown,
    /// `launch` names this client's launch, which was consumed already.
    LaunchAlreadyUsed,
    /// `launch` names this client's launch, which is past its expiry.
    LaunchExpired,
    /// `aud` does not name this server's origin, its FHIR base.
    InvalidAudience,
}

impl AuthorizeRefusal {
    /// The sentence saying why: the local page's body, and the
    /// `error_description` when the refusal goes back to the client. Plain
    /// ASCII without `"` or `\`, as RFC 6749 §4.1.2.1 requires of an
    /// `error_description`.
    #[must_use]
    pub fn description(self) -> &'static str {
        match self {
            AuthorizeRefusal::InvalidRedirectUri => {
                "The supplied redirect_uri is not a well-formed URL."
            }
            AuthorizeRefusal::InvalidScheme => "The supplied redirect_uri must use http or https.",
            AuthorizeRefusal::InvalidClientId => {
                "The supplied client_id is not one an app can be registered under."
            }
            AuthorizeRefusal::DisabledClient => "The supplied client_id has been disabled.",
            AuthorizeRefusal::RedirectUriNotAllowed => {
                "The supplied redirect_uri is not registered for this client."
            }
            AuthorizeRefusal::UnsupportedResponseType => {
                "The app asked for a kind of sign-in this server doesn't support."
            }
            AuthorizeRefusal::UnsupportedCodeChallengeMethod => {
                "The app's sign-in request uses a security method this server doesn't support."
            }
            AuthorizeRefusal::InvalidCodeChallenge => {
                "The app's sign-in request has a malformed security check."
            }
            AuthorizeRefusal::LaunchUnknown => "This launch isn't recognized. Open the app again.",
            AuthorizeRefusal::LaunchAlreadyUsed => {
                "This launch was already used. Open the app again."
            }
            AuthorizeRefusal::LaunchExpired => "This launch has expired. Open the app again.",
            AuthorizeRefusal::InvalidAudience => {
                "The app asked for a different server than this one."
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use strum::IntoEnumIterator as _;

    use super::*;
    use crate::domain::client_redirect::{
        BROWSER_SIGNED_OUT_DESCRIPTION, REQUEST_DECLINED_DESCRIPTION,
        SCOPES_NOT_REGISTERED_DESCRIPTION,
    };

    /// RFC 6749 §4.1.2.1: `error_description` is `%x20-21 / %x23-5B /
    /// %x5D-7E`, printable ASCII without `"` or `\`, and the tests also
    /// refuse the empty string.
    fn is_error_description(text: &str) -> bool {
        !text.is_empty()
            && text
                .bytes()
                .all(|byte| matches!(byte, 0x20..=0x21 | 0x23..=0x5B | 0x5D..=0x7E))
    }

    /// Every reason `/oauth/authorize` sends or shows is a valid
    /// `error_description`, and so are the three fixed sentences of the client
    /// callback.
    #[test]
    fn every_description_is_a_valid_error_description() {
        for kind in AuthorizeRefusal::iter() {
            assert!(
                is_error_description(kind.description()),
                "{kind:?}: {:?}",
                kind.description()
            );
        }
        for description in [
            SCOPES_NOT_REGISTERED_DESCRIPTION,
            BROWSER_SIGNED_OUT_DESCRIPTION,
            REQUEST_DECLINED_DESCRIPTION,
        ] {
            assert!(is_error_description(description), "{description:?}");
        }
    }

    /// The check refuses the two characters RFC 6749 leaves out, and
    /// anything outside printable ASCII.
    #[test]
    fn a_quote_backslash_or_non_ascii_is_not_an_error_description() {
        for text in ["say \"hi\"", "a\\b", "caf\u{e9}", "tab\there", ""] {
            assert!(!is_error_description(text), "{text:?}");
        }
    }
}
