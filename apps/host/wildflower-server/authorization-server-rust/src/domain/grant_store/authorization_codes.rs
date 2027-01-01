//! [`AuthorizationCodesTx`] — the `authorization_codes` table: the issued,
//! single-use codes `/oauth/token` redeems.

use chrono::{DateTime, Utc};

use crate::domain::authorization_code::AuthorizationCode;
use crate::domain::authorization_server_error::AuthorizationServerError;

/// The issued authorization codes. Every method is one primitive on the caller's
/// [`GrantStore`](super::GrantStore) scope: a single statement, or a few
/// that land together within that scope.
pub trait AuthorizationCodesTx {
    /// Atomically read-and-delete the authorization `code` (`DELETE …
    /// RETURNING`), returning the row exactly once or `None` to any racer —
    /// RFC 6749 §10.5 single-use.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the delete-returning query fails or
    /// a returned row cannot be mapped to an [`AuthorizationCode`].
    fn redeem_authorization_code(
        &mut self,
        code: &str,
    ) -> Result<Option<AuthorizationCode>, AuthorizationServerError>;

    /// Look up the code issued for a given `request_id`, or `None` when absent —
    /// used by the authorize-status poll to build the final redirect URL.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the read fails or a returned row
    /// cannot be mapped to an [`AuthorizationCode`].
    fn authorization_code_by_request_id(
        &mut self,
        request_id: &str,
    ) -> Result<Option<AuthorizationCode>, AuthorizationServerError>;

    /// Persist a freshly-minted authorization code.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the insert fails (for example a
    /// unique-constraint violation on the code).
    fn issue_authorization_code(
        &mut self,
        code: &AuthorizationCode,
    ) -> Result<(), AuthorizationServerError>;

    /// Delete every authorization code whose `expires_at` fell before `cutoff`,
    /// returning how many rows went. Redemption already deletes a code as it is
    /// used, so this reaps only abandoned ones.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the delete fails.
    fn delete_authorization_codes_expired_before(
        &mut self,
        cutoff: DateTime<Utc>,
    ) -> Result<usize, AuthorizationServerError>;

    /// Delete every authorization code issued to `client_id`, returning how
    /// many rows went: part of deleting the client.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the delete fails.
    fn delete_authorization_codes_for_client(
        &mut self,
        client_id: &str,
    ) -> Result<usize, AuthorizationServerError>;

    /// Delete every authorization code, whichever client it was issued to,
    /// returning how many rows went: part of resetting the server's access.
    ///
    /// # Errors
    ///
    /// [`AuthorizationServerError::Infrastructure`] if the delete fails.
    fn delete_every_authorization_code(&mut self) -> Result<usize, AuthorizationServerError>;
}
