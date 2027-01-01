//! [`LaunchContext`] — a SMART App Launch `launch` value this server handed
//! out, and what it binds. The app echoes it back at `/oauth/authorize`, and
//! the request that presents it consumes it, once: a second presentation,
//! from anyone, is refused.

use chrono::{DateTime, Duration, Utc};
use diesel::prelude::{Insertable, Queryable, Selectable};

use crate::db::launch_contexts::launch_contexts;

/// Lifetime of a [`LaunchContext`], from mint to the `/oauth/authorize` that
/// consumes it: five minutes, the same as a parked authorization request's.
pub const LAUNCH_CONTEXT_TTL: Duration = Duration::minutes(5);

/// One SMART App Launch `launch` value this server handed out, and what it
/// binds. Minted in-process (the apps launch route, the base's launch) through
/// the `LaunchContexts`
/// capability, and consumed single-use by the `/oauth/authorize` request that
/// presents it. Diesel-mapped 1:1 to the `launch_contexts` table.
///
/// A launch is for one OAuth client ([`LaunchContext::for_client`]) or for a
/// server's launcher, which any client may consume
/// ([`LaunchContext::for_server_launcher`]). Only a launch for one client can
/// bind a patient: the client and patient fields are private so no other shape
/// can be built, and the table's CHECK holds the same rule.
#[derive(Debug, Clone, PartialEq, Eq, Queryable, Selectable, Insertable)]
#[diesel(table_name = launch_contexts)]
#[diesel(check_for_backend(diesel::sqlite::Sqlite))]
pub struct LaunchContext {
    /// Primary key — the opaque `launch` value the app is handed and echoes
    /// back at `/oauth/authorize`.
    pub nonce: String,
    /// The OAuth client the launch is for; an authorize from any other client
    /// can't consume it. `None` for a launch minted for the server launcher,
    /// which any client may consume.
    client_id: Option<String>,
    /// The patient the launch binds, if any. It must be a bare `Patient` id
    /// (`pat-1`, not `Patient/pat-1`), as the token's `patient` carries it;
    /// whatever mints a launch that binds a patient must check that. When
    /// set, the request it starts records that patient, and the consent
    /// approval must name the same one.
    /// Set only alongside `client_id`.
    patient: Option<String>,
    /// When the launch was minted.
    pub created_at: DateTime<Utc>,
    /// Instant after which the launch can no longer be consumed.
    pub expires_at: DateTime<Utc>,
    /// When `/oauth/authorize` consumed the launch; `None` while unused.
    pub consumed_at: Option<DateTime<Utc>>,
}

impl LaunchContext {
    /// A fresh, unconsumed launch `nonce` for `client_id`, binding `patient`
    /// when given, expiring [`LAUNCH_CONTEXT_TTL`] after `now`.
    #[must_use]
    pub fn for_client(
        nonce: String,
        client_id: &str,
        patient: Option<String>,
        now: DateTime<Utc>,
    ) -> Self {
        LaunchContext {
            nonce,
            client_id: Some(client_id.to_owned()),
            patient,
            created_at: now,
            expires_at: now + LAUNCH_CONTEXT_TTL,
            consumed_at: None,
        }
    }

    /// A fresh, unconsumed launch `nonce` for the base's launch of a server's
    /// launcher, expiring [`LAUNCH_CONTEXT_TTL`] after `now`. Any client may
    /// consume it: the launcher can be any app the Owner set, so the base
    /// can't name its client. It binds no patient.
    #[must_use]
    pub fn for_server_launcher(nonce: String, now: DateTime<Utc>) -> Self {
        LaunchContext {
            nonce,
            client_id: None,
            patient: None,
            created_at: now,
            expires_at: now + LAUNCH_CONTEXT_TTL,
            consumed_at: None,
        }
    }

    /// The OAuth client the launch is for; `None` for a launch any client may
    /// consume.
    #[must_use]
    pub fn client_id(&self) -> Option<&str> {
        self.client_id.as_deref()
    }

    /// The patient the launch binds, if any.
    #[must_use]
    pub fn patient(&self) -> Option<&str> {
        self.patient.as_deref()
    }

    /// Whether `client_id` may consume the launch: it is for that client, or
    /// for any client.
    #[must_use]
    pub fn admits_client(&self, client_id: &str) -> bool {
        self.client_id
            .as_deref()
            .is_none_or(|launch_client_id| launch_client_id == client_id)
    }
}

/// Why `/oauth/authorize` could not consume a presented `launch`; the request
/// is refused as `invalid_request`. The consume is one conditional update, so
/// of two racing requests exactly one wins; only when it finds nothing is the
/// launch read back to say why, in this order: no launch, another client's
/// launch, already used, expired.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LaunchRefusal {
    /// No launch has this nonce: never minted, or expired and pruned.
    Unknown,
    /// The launch is for a different client. Checked before anything else,
    /// so a wrong client never learns whether the launch was used or has
    /// expired, and it is refused as if the launch were unknown.
    ForAnotherApp,
    /// The launch was consumed already.
    AlreadyUsed,
    /// The launch is past its expiry.
    Expired,
}

/// Why no launch was minted for the client registered with a
/// `software_id`: a launch is for one client, so it is minted only when
/// exactly one client has that `software_id`, and that client isn't
/// disabled.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SoftwareIdRefusal {
    /// No client is registered with the `software_id`.
    NoClient,
    /// More than one client is registered with the `software_id`, which
    /// registration refuses; only a store written some other way holds it.
    SeveralClients,
    /// The one client registered with the `software_id` is disabled.
    ClientDisabled,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A launch for one client admits only that client; a launch for any
    /// client admits every client and binds no patient.
    #[test]
    fn a_launch_admits_its_client_or_any_client() {
        let now = Utc::now();
        let for_app = LaunchContext::for_client("n1".to_owned(), "app", None, now);
        assert!(for_app.admits_client("app"));
        assert!(!for_app.admits_client("other-app"));

        let for_server_launcher = LaunchContext::for_server_launcher("n2".to_owned(), now);
        assert_eq!(for_server_launcher.client_id(), None);
        assert_eq!(for_server_launcher.patient(), None);
        assert!(for_server_launcher.admits_client("app"));
        assert!(for_server_launcher.admits_client("other-app"));
    }
}
