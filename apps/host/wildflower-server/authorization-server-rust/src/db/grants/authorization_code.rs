//! Authorization-code grants in the store: the `authorization_code_grants` table
//! and its single-kind query bodies. A code grant is the standing consent for a
//! `(client_id, redirect_uri)` pair — the identity `/authorize` looks up when it
//! asks whether a code may be issued without asking the Owner (see
//! [`AuthorizationCodeGrant`] for the conditions). Single-kind operations hit this concrete
//! table directly; the cross-kind reads live in [`super::general`].

use chrono::{DateTime, Utc};
use diesel::prelude::*;
use diesel::sqlite::SqliteConnection;
use url::Url;

use super::JsonPatientLimit;
use crate::db::shared::JsonStrings;
use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::grant::AuthorizationCodeGrant;

diesel::table! {
    /// The standing code grants. `UNIQUE (client_id, redirect_uri)` holds the
    /// table to one standing consent per app per redirect URI, so two
    /// approvals racing to insert can't both succeed.
    authorization_code_grants (id) {
        id -> Text,
        client_id -> Text,
        scopes -> Text,
        granted_at -> TimestamptzSqlite,
        last_used_at -> Nullable<TimestamptzSqlite>,
        patient_limit -> Text,
        redirect_uri -> Text,
    }
}

/// Insert a brand-new authorization-code grant row — a plain single-table
/// insert. The insert branch of a first-time approval, and a test/seed helper;
/// the scope-union re-approval flow is
/// `GrantRecorder::record_code_grant`,
/// which reads then chooses this or [`update_authorization_code_grant`]. The
/// caller hands the concrete grant, so the store never inspects a polymorphic
/// value to choose the table.
pub(super) fn create_authorization_code_grant(
    conn: &mut SqliteConnection,
    grant: &AuthorizationCodeGrant,
) -> Result<(), AuthorizationServerError> {
    diesel::insert_into(authorization_code_grants::table)
        .values(grant.clone())
        .execute(conn)
        .map_err(|e| {
            AuthorizationServerError::infrastructure("create_authorization_code_grant failed", e)
        })?;
    Ok(())
}

/// Find an existing authorization-code grant for the (`client_id`,
/// `redirect_uri`) pair so `/authorize` can decide whether to short-circuit
/// the consent prompt. A single-kind lookup, so it hits the concrete table
/// and returns the concrete struct — a device grant for the same client
/// can never satisfy it.
pub(super) fn grant_by_client_and_redirect(
    conn: &mut SqliteConnection,
    client_id: &str,
    redirect_uri: &Url,
) -> Result<Option<AuthorizationCodeGrant>, AuthorizationServerError> {
    authorization_code_grants::table
        .filter(authorization_code_grants::client_id.eq(client_id))
        .filter(authorization_code_grants::redirect_uri.eq(redirect_uri.as_str()))
        .select(AuthorizationCodeGrant::as_select())
        .first(conn)
        .optional()
        .map_err(|e| {
            AuthorizationServerError::infrastructure("grant_by_client_and_redirect failed", e)
        })
}

/// Overwrite the mutable fields (`scopes`, `granted_at`, `patient_limit`) of the
/// authorization-code grant identified by `grant.id` — the write half of a
/// re-approval, after
/// `GrantRecorder::record_code_grant`
/// has read the standing grant and folded the re-approval into it via
/// [`absorb_reapproval`](crate::domain::grant::CumulativeConsent), in the same
/// write scope as that read, so two concurrent approvals serialise at the read
/// rather than both reading the pre-merge row and one losing its scope union;
/// this body is just the `UPDATE`.
pub(super) fn update_authorization_code_grant(
    conn: &mut SqliteConnection,
    grant: &AuthorizationCodeGrant,
) -> Result<(), AuthorizationServerError> {
    diesel::update(authorization_code_grants::table.find(&grant.id))
        .set((
            authorization_code_grants::scopes.eq(JsonStrings(grant.scopes.clone())),
            authorization_code_grants::granted_at.eq(grant.granted_at),
            authorization_code_grants::patient_limit
                .eq(JsonPatientLimit(grant.patient_limit.clone())),
        ))
        .execute(conn)
        .map_err(|e| {
            AuthorizationServerError::infrastructure("update_authorization_code_grant failed", e)
        })?;
    Ok(())
}

/// Set the `last_used_at` of the authorization-code grant `id` to `now`, the
/// one column a re-approval's update leaves alone.
pub(super) fn stamp_authorization_code_grant_used(
    conn: &mut SqliteConnection,
    id: &str,
    now: DateTime<Utc>,
) -> Result<(), AuthorizationServerError> {
    diesel::update(authorization_code_grants::table.find(id))
        .set(authorization_code_grants::last_used_at.eq(now))
        .execute(conn)
        .map_err(|e| {
            AuthorizationServerError::infrastructure(
                "stamp_authorization_code_grant_used failed",
                e,
            )
        })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::domain::grant_store::*;
    use chrono::{DateTime, Utc};
    use url::Url;
    use uuid::Uuid;

    use crate::db::SqliteGrantStore;
    use crate::domain::grant::{AuthorizationCodeGrant, CumulativeConsent, PatientLimit};
    use crate::domain::test_fake::patients;

    /// The create-or-union upsert transaction, inlined here so the db test drives
    /// the real adapter's grant primitives directly instead of reaching up into a
    /// domain capability. Mirrors
    /// `domain::capabilities::writers::GrantRecorder::record_code_grant`.
    fn upsert_code_grant(
        store: &SqliteGrantStore,
        client_id: &str,
        redirect: &Url,
        scopes: &[String],
        approved_limit: &PatientLimit,
        now: DateTime<Utc>,
    ) {
        store
            .write(
                |tx| match tx.grant_by_client_and_redirect(client_id, redirect)? {
                    Some(mut grant) => {
                        grant.absorb_reapproval(scopes, approved_limit, now);
                        tx.update_authorization_code_grant(&grant)
                    }
                    None => tx.create_authorization_code_grant(&AuthorizationCodeGrant {
                        id: Uuid::new_v4().to_string(),
                        client_id: client_id.to_owned(),
                        scopes: scopes.to_vec(),
                        granted_at: now,
                        last_used_at: None,
                        patient_limit: approved_limit.clone(),
                        redirect_uri: redirect.clone(),
                    }),
                },
            )
            .expect("upsert code grant");
    }

    /// `url`, parsed.
    fn read(url: &str) -> Url {
        Url::parse(url).expect("valid url")
    }

    /// The `GrantRecorder::record_code_grant` action, driven end-to-end against
    /// the real `SQLite` adapter: a first approval inserts (via
    /// `create_authorization_code_grant`), a re-approval reads the standing
    /// grant, unions scopes (cumulative consent) and writes it back through
    /// `update_authorization_code_grant` — all inside the action's
    /// `BEGIN IMMEDIATE` transaction, against one row. The pure union decision
    /// is unit-tested against the fake in `domain::capabilities::writers`; this proves
    /// the same script lands correctly through diesel.
    #[test]
    fn upsert_action_inserts_then_unions_scopes_over_sqlite() {
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        let redirect = read("https://example.com/cb");
        let now = Utc::now();

        upsert_code_grant(
            &store,
            "client-a",
            &redirect,
            &["read".to_owned()],
            &patients(&["pat-1"]),
            now,
        );
        let grant = store
            .read(|tx| tx.grant_by_client_and_redirect("client-a", &redirect))
            .expect("query")
            .expect("present");
        assert_eq!(grant.scopes, vec!["read".to_owned()]);
        assert_eq!(grant.patient_limit, patients(&["pat-1"]));

        // Re-approve with an overlapping + a new scope: union, not replace.
        upsert_code_grant(
            &store,
            "client-a",
            &redirect,
            &["read".to_owned(), "write".to_owned()],
            &patients(&["pat-2"]),
            Utc::now(),
        );
        let updated = store
            .read(|tx| tx.grant_by_client_and_redirect("client-a", &redirect))
            .expect("query")
            .expect("present");
        assert_eq!(
            updated.id, grant.id,
            "the same grant is updated, not duplicated"
        );
        assert_eq!(updated.scopes, vec!["read".to_owned(), "write".to_owned()]);
        assert_eq!(updated.patient_limit, patients(&["pat-1", "pat-2"]));
        assert_eq!(store.read(|tx| tx.all_grants()).expect("list").len(), 1);
    }

    /// The stamp sets `last_used_at`, and a re-approval's update, which
    /// writes only the consent fields, keeps it.
    #[test]
    fn a_reapproval_keeps_the_stamp_over_sqlite() {
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        let redirect = read("https://example.com/cb");
        upsert_code_grant(
            &store,
            "client-a",
            &redirect,
            &["read".to_owned()],
            &PatientLimit::nobody(),
            Utc::now(),
        );
        let grant = store
            .read(|tx| tx.grant_by_client_and_redirect("client-a", &redirect))
            .expect("query")
            .expect("present");
        assert_eq!(grant.last_used_at, None);

        let used_at: DateTime<Utc> = "2026-10-20T12:00:00Z".parse().expect("instant");
        store
            .write(|tx| tx.stamp_authorization_code_grant_used(&grant.id, used_at))
            .expect("stamp");
        upsert_code_grant(
            &store,
            "client-a",
            &redirect,
            &["write".to_owned()],
            &PatientLimit::nobody(),
            Utc::now(),
        );
        let reapproved = store
            .read(|tx| tx.grant_by_client_and_redirect("client-a", &redirect))
            .expect("query")
            .expect("present");
        assert_eq!(reapproved.last_used_at, Some(used_at));
    }
}
