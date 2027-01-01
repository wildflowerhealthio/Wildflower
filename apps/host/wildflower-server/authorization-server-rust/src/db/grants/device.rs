//! Device grants in the store: the `device_grants` table and its single-kind query
//! bodies. A device grant is the durable record a device-code approval leaves for a
//! `(client_id, device_name)` pair — the identity token exchange stamps onto
//! `refresh_token_families.grant_id`, and the one a re-pairing upserts against.
//! Single-kind operations hit this concrete table; the cross-kind reads live in
//! [`super::general`].

use chrono::{DateTime, Utc};
use diesel::prelude::*;
use diesel::sqlite::SqliteConnection;

use super::JsonPatientLimit;
use crate::db::shared::JsonStrings;
use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::grant::DeviceGrant;

diesel::table! {
    /// The standing device grants. `UNIQUE (client_id, device_name)` holds the
    /// table to one pairing per app per device name; `device_name` is
    /// `NOT NULL`, so the key covers every row.
    device_grants (id) {
        id -> Text,
        client_id -> Text,
        scopes -> Text,
        granted_at -> TimestamptzSqlite,
        last_used_at -> Nullable<TimestamptzSqlite>,
        patient_limit -> Text,
        device_name -> Text,
    }
}

/// Insert a brand-new device grant row — a plain single-table insert. The
/// insert branch of a first-time pairing, and a test/seed helper; the
/// scope-union re-pairing flow is
/// `GrantRecorder::record_device_grant`, which
/// reads then chooses this or [`update_device_grant`]. The caller hands the
/// concrete grant, so the store never inspects a polymorphic value to choose the
/// table.
pub(super) fn create_device_grant(
    conn: &mut SqliteConnection,
    grant: &DeviceGrant,
) -> Result<(), AuthorizationServerError> {
    diesel::insert_into(device_grants::table)
        .values(grant.clone())
        .execute(conn)
        .map_err(|e| AuthorizationServerError::infrastructure("create_device_grant failed", e))?;
    Ok(())
}

/// Find an existing device grant for the (`client_id`, `device_name`) pair —
/// the identity a re-pairing upserts against, and the lookup token exchange
/// uses to stamp `refresh_token_families.grant_id`. Hits the concrete
/// table.
pub(super) fn device_grant_by_client_and_device_name(
    conn: &mut SqliteConnection,
    client_id: &str,
    device_name: &str,
) -> Result<Option<DeviceGrant>, AuthorizationServerError> {
    device_grants::table
        .filter(device_grants::client_id.eq(client_id))
        .filter(device_grants::device_name.eq(device_name))
        .select(DeviceGrant::as_select())
        .first(conn)
        .optional()
        .map_err(|e| {
            AuthorizationServerError::infrastructure(
                "device_grant_by_client_and_device_name failed",
                e,
            )
        })
}

/// Overwrite the mutable fields (`scopes`, `granted_at`, `patient_limit`) of the
/// device grant identified by `grant.id` — the write half of a device
/// re-pairing, after
/// `GrantRecorder::record_device_grant` has read
/// the standing grant and folded the re-approval into it via
/// [`absorb_reapproval`](crate::domain::grant::CumulativeConsent), in the same
/// write scope as that read; this body is just the `UPDATE`.
pub(super) fn update_device_grant(
    conn: &mut SqliteConnection,
    grant: &DeviceGrant,
) -> Result<(), AuthorizationServerError> {
    diesel::update(device_grants::table.find(&grant.id))
        .set((
            device_grants::scopes.eq(JsonStrings(grant.scopes.clone())),
            device_grants::granted_at.eq(grant.granted_at),
            device_grants::patient_limit.eq(JsonPatientLimit(grant.patient_limit.clone())),
        ))
        .execute(conn)
        .map_err(|e| AuthorizationServerError::infrastructure("update_device_grant failed", e))?;
    Ok(())
}

/// Set the `last_used_at` of the device grant `id` to `now`, the one column a
/// re-pairing's update leaves alone.
pub(super) fn stamp_device_grant_used(
    conn: &mut SqliteConnection,
    id: &str,
    now: DateTime<Utc>,
) -> Result<(), AuthorizationServerError> {
    diesel::update(device_grants::table.find(id))
        .set(device_grants::last_used_at.eq(now))
        .execute(conn)
        .map_err(|e| {
            AuthorizationServerError::infrastructure("stamp_device_grant_used failed", e)
        })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::domain::grant_store::*;
    use chrono::{DateTime, Utc};
    use uuid::Uuid;

    use crate::db::SqliteGrantStore;
    use crate::domain::grant::{CumulativeConsent, DeviceGrant, PatientLimit};

    /// The create-or-union device-grant upsert transaction, inlined here so the db
    /// test drives the real adapter's grant primitives directly instead of
    /// reaching up into a domain capability. Mirrors
    /// `domain::capabilities::writers::GrantRecorder::record_device_grant`.
    fn upsert_device_grant(
        store: &SqliteGrantStore,
        client_id: &str,
        device_name: &str,
        scopes: &[String],
        approved_limit: &PatientLimit,
        now: DateTime<Utc>,
    ) {
        store
            .write(|tx| {
                match tx.device_grant_by_client_and_device_name(client_id, device_name)? {
                    Some(mut grant) => {
                        grant.absorb_reapproval(scopes, approved_limit, now);
                        tx.update_device_grant(&grant)
                    }
                    None => tx.create_device_grant(&DeviceGrant {
                        id: Uuid::new_v4().to_string(),
                        client_id: client_id.to_owned(),
                        scopes: scopes.to_vec(),
                        granted_at: now,
                        last_used_at: None,
                        patient_limit: approved_limit.clone(),
                        device_name: device_name.to_owned(),
                    }),
                }
            })
            .expect("upsert device grant");
    }

    /// The `GrantRecorder::record_device_grant` action over the real `SQLite` adapter: a first
    /// pairing mints a durable device grant (via `create_device_grant`), and
    /// re-pairing under the same `(client_id, device_name)` reads then unions
    /// scopes onto the same row through `update_device_grant` — all inside the
    /// action's `BEGIN IMMEDIATE`. A different device name is a distinct grant.
    #[test]
    fn upsert_action_inserts_then_unions_scopes_over_sqlite() {
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        let now = Utc::now();

        upsert_device_grant(
            &store,
            "client-a",
            "Ada's laptop",
            &["openid".to_owned()],
            &PatientLimit::nobody(),
            now,
        );
        let grant = store
            .read(|tx| tx.device_grant_by_client_and_device_name("client-a", "Ada's laptop"))
            .expect("query")
            .expect("present");
        assert_eq!(grant.scopes, vec!["openid".to_owned()]);
        assert_eq!(grant.device_name, "Ada's laptop");

        upsert_device_grant(
            &store,
            "client-a",
            "Ada's laptop",
            &["openid".to_owned(), "offline_access".to_owned()],
            &PatientLimit::nobody(),
            Utc::now(),
        );
        let updated = store
            .read(|tx| tx.device_grant_by_client_and_device_name("client-a", "Ada's laptop"))
            .expect("query")
            .expect("present");
        assert_eq!(
            updated.id, grant.id,
            "re-pairing the same device updates one grant"
        );
        assert_eq!(
            updated.scopes,
            vec!["openid".to_owned(), "offline_access".to_owned()],
        );
        assert_eq!(store.read(|tx| tx.all_grants()).expect("list").len(), 1);

        // A different device name for the same client is a distinct grant.
        upsert_device_grant(
            &store,
            "client-a",
            "Ada's phone",
            &["openid".to_owned()],
            &PatientLimit::nobody(),
            Utc::now(),
        );
        assert_eq!(store.read(|tx| tx.all_grants()).expect("list").len(), 2);
    }

    /// The stamp sets `last_used_at`, and a re-pairing's update, which writes
    /// only the consent fields, keeps it.
    #[test]
    fn a_repairing_keeps_the_stamp_over_sqlite() {
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        upsert_device_grant(
            &store,
            "client-a",
            "Kitchen iPad",
            &["read".to_owned()],
            &PatientLimit::nobody(),
            Utc::now(),
        );
        let grant = store
            .read(|tx| tx.device_grant_by_client_and_device_name("client-a", "Kitchen iPad"))
            .expect("query")
            .expect("present");
        assert_eq!(grant.last_used_at, None);

        let used_at: DateTime<Utc> = "2026-10-20T12:00:00Z".parse().expect("instant");
        store
            .write(|tx| tx.stamp_device_grant_used(&grant.id, used_at))
            .expect("stamp");
        upsert_device_grant(
            &store,
            "client-a",
            "Kitchen iPad",
            &["write".to_owned()],
            &PatientLimit::nobody(),
            Utc::now(),
        );
        let repaired = store
            .read(|tx| tx.device_grant_by_client_and_device_name("client-a", "Kitchen iPad"))
            .expect("query")
            .expect("present");
        assert_eq!(repaired.last_used_at, Some(used_at));
    }
}
