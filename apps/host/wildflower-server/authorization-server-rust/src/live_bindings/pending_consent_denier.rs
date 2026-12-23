//! The [`PendingConsentDenier`] binding — for the host, in-process: declines
//! a pending consent with the Owner's own authority, as the Deny on its
//! notification does, without a browser.

use std::sync::Arc;

use chrono::Utc;

use super::state::AuthorizationServerState;
use super::LiveConsentDecider;
use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::capabilities::ConsentDecider;
use crate::domain::consent_key::ConsentKey;

/// Declines pending consents as the Owner. Cheap to clone.
/// [`crate::setup_authorization_server`] hands one out on
/// [`AuthorizationServer::pending_consent_denier`](crate::AuthorizationServer::pending_consent_denier).
///
/// A denial takes the same path as the consent pages' Deny
/// (`/authorization/oauth-consents/{id}/deny`, `/authorization/devices/{userCode}/deny`,
/// which a browser pairing shares with a device, and a session widening's):
/// the request is marked denied, the newest pending consent is republished,
/// and the requester's wait page or device poll ends as denied.
#[derive(Clone)]
pub struct PendingConsentDenier {
    /// The consent-deciding capability, holding the Owner's grant.
    consent_decider: Arc<LiveConsentDecider>,
}

impl PendingConsentDenier {
    /// A denier over the authorization server's `state`, deciding with the
    /// Owner's grant.
    pub(crate) fn new(state: &Arc<AuthorizationServerState>) -> Self {
        PendingConsentDenier {
            consent_decider: Arc::new(ConsentDecider::new(
                state.store.clone(),
                state.owner_approval(),
                state.owner_grant.clone(),
                state.stale_session_cutoff.clone(),
            )),
        }
    }

    /// Decline the request `consent` names, on a blocking thread.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::OAuthConsentNotFound`],
    /// [`AuthorizationServerError::DeviceConsentNotFound`] or
    /// [`AuthorizationServerError::SessionWideningNotFound`] when the request
    /// no longer waits for the Owner: decided, expired, or gone. A request
    /// already decided stays as it was decided. The store's error when the
    /// write fails, and [`AuthorizationServerError::Infrastructure`] when the
    /// blocking thread does.
    pub async fn deny(&self, consent: ConsentKey) -> Result<(), AuthorizationServerError> {
        let consent_decider = Arc::clone(&self.consent_decider);
        tokio::task::spawn_blocking(move || match consent {
            ConsentKey::AuthorizationCode { id } => consent_decider
                .deny_oauth_consent(&id, Utc::now())
                .map(|_| ()),
            // A browser pairing is decided at the device page, as a device is.
            ConsentKey::DeviceCode { user_code } | ConsentKey::BrowserPairing { user_code } => {
                consent_decider.deny_device_consent(&user_code, Utc::now())
            }
            ConsentKey::SessionWidening { id } => {
                consent_decider.deny_session_widening(&id, Utc::now())
            }
        })
        .await
        .map_err(|error| {
            AuthorizationServerError::infrastructure("denying a pending consent", error)
        })?
    }
}
