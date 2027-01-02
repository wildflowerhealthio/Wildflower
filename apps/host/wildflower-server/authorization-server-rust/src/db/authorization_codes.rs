//! `authorization_codes` — the single-use codes ([`AuthorizationCode`])
//! an approval issues and `/oauth/token` redeems: the [`AuthorizationCodesTx`]
//! primitives on [`SqliteGrantTx`].

use chrono::{DateTime, Utc};
use diesel::prelude::*;

use crate::db::grant_store::SqliteGrantTx;
use crate::domain::authorization_code::AuthorizationCode;
use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::grant_store::AuthorizationCodesTx;

diesel::table! {
    authorization_codes (code) {
        code -> Text,
        request_id -> Text,
        client_id -> Text,
        redirect_uri -> Text,
        code_challenge -> Text,
        granted_scopes -> Text,
        patient -> Nullable<Text>,
        issued_at -> TimestamptzSqlite,
        expires_at -> TimestamptzSqlite,
        sid -> Text,
    }
}

impl AuthorizationCodesTx for SqliteGrantTx<'_> {
    /// Atomically read-and-delete the authorization code so a `/token`
    /// redemption either gets the row exactly once or sees `None`. Wins the
    /// RFC 6749 §10.5 single-use race against any concurrent redeemer of the
    /// same code — `DELETE … RETURNING` runs under `SQLite`'s write lock, so
    /// only one caller's `Ok(Some)` lands and any racer sees `Ok(None)`.
    fn redeem_authorization_code(
        &mut self,
        code: &str,
    ) -> Result<Option<AuthorizationCode>, AuthorizationServerError> {
        let conn = &mut *self.conn;
        diesel::delete(authorization_codes::table.find(code))
            .returning(AuthorizationCode::as_returning())
            .get_result(conn)
            .optional()
            .map_err(|e| {
                AuthorizationServerError::infrastructure("redeem_authorization_code failed", e)
            })
    }

    /// Look up the code that was issued for a given `request_id`, used by the
    /// authorize-status poll to build the final redirect URL.
    fn authorization_code_by_request_id(
        &mut self,
        request_id: &str,
    ) -> Result<Option<AuthorizationCode>, AuthorizationServerError> {
        let conn = &mut *self.conn;
        authorization_codes::table
            .filter(authorization_codes::request_id.eq(request_id))
            .select(AuthorizationCode::as_select())
            .first(conn)
            .optional()
            .map_err(|e| {
                AuthorizationServerError::infrastructure(
                    "authorization_code_by_request_id failed",
                    e,
                )
            })
    }

    /// Persist a freshly-minted authorization code.
    fn issue_authorization_code(
        &mut self,
        code: &AuthorizationCode,
    ) -> Result<(), AuthorizationServerError> {
        let conn = &mut *self.conn;
        diesel::insert_into(authorization_codes::table)
            .values(code.clone())
            .execute(conn)
            .map_err(|e| {
                AuthorizationServerError::infrastructure("issue_authorization_code failed", e)
            })?;
        Ok(())
    }

    /// Delete every authorization code that expired before `cutoff`, returning how
    /// many rows went. Redemption already deletes a code as it is used
    /// ([`Self::redeem_authorization_code`]), so this only reaps abandoned ones.
    ///
    /// `cutoff` is the *retention* cutoff, not `now`; the window is the caller's
    /// (`domain::retention::purge_expired`).
    fn delete_authorization_codes_expired_before(
        &mut self,
        cutoff: DateTime<Utc>,
    ) -> Result<usize, AuthorizationServerError> {
        let conn = &mut *self.conn;
        diesel::delete(
            authorization_codes::table.filter(authorization_codes::expires_at.lt(cutoff)),
        )
        .execute(conn)
        .map_err(|e| {
            AuthorizationServerError::infrastructure(
                "delete_authorization_codes_expired_before failed",
                e,
            )
        })
    }

    /// Delete the client's codes in one statement.
    fn delete_authorization_codes_for_client(
        &mut self,
        client_id: &str,
    ) -> Result<usize, AuthorizationServerError> {
        let conn = &mut *self.conn;
        diesel::delete(
            authorization_codes::table.filter(authorization_codes::client_id.eq(client_id)),
        )
        .execute(conn)
        .map_err(|e| {
            AuthorizationServerError::infrastructure(
                "delete_authorization_codes_for_client failed",
                e,
            )
        })
    }

    fn delete_every_authorization_code(&mut self) -> Result<usize, AuthorizationServerError> {
        diesel::delete(authorization_codes::table)
            .execute(&mut *self.conn)
            .map_err(|e| {
                AuthorizationServerError::infrastructure(
                    "delete_every_authorization_code failed",
                    e,
                )
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_support::{arb_timestamp, arb_url};
    use crate::db::SqliteGrantStore;
    use crate::domain::grant_store::*;
    use proptest::prelude::*;

    /// An authorization code with every field drawn independently, binding a
    /// patient or not.
    fn arb_authorization_code() -> impl Strategy<Value = AuthorizationCode> {
        (
            "[a-zA-Z0-9_-]{1,40}",
            "[a-zA-Z0-9_-]{1,32}",
            "[a-zA-Z0-9_-]{1,32}",
            arb_url(),
            "[A-Za-z0-9_-]{43}",
            prop::collection::vec("[a-z][a-z0-9_]{0,15}", 0..5),
            prop::option::of("[a-zA-Z0-9-]{1,32}"),
            arb_timestamp(),
            arb_timestamp(),
            "[a-zA-Z0-9-]{1,36}",
        )
            .prop_map(
                |(
                    code,
                    request_id,
                    client_id,
                    redirect_uri,
                    code_challenge,
                    granted_scopes,
                    patient,
                    issued_at,
                    expires_at,
                    sid,
                )| AuthorizationCode {
                    code,
                    request_id,
                    client_id,
                    redirect_uri,
                    code_challenge,
                    granted_scopes,
                    patient,
                    issued_at,
                    expires_at,
                    sid,
                },
            )
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(48))]

        /// Any issued code reads back by its request exactly as it was issued.
        #[test]
        fn issue_and_fetch_round_trip(code in arb_authorization_code()) {
            let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
            store.write(|tx| tx.issue_authorization_code(&code)).expect("issue");
            let fetched = store
                .read(|tx| tx.authorization_code_by_request_id(&code.request_id))
                .expect("query")
                .expect("row present");
            prop_assert_eq!(fetched, code);
        }
    }

    proptest! {
        /// Deleting every code takes every code, whichever client it was
        /// issued to, and counts what went.
        #[test]
        fn delete_every_authorization_code_leaves_none(
            codes in prop::collection::vec(arb_authorization_code(), 0..5)
        ) {
            let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
            // A code and a request each hold one code at most, so the drawn
            // codes are numbered apart.
            let issued: std::collections::HashMap<String, AuthorizationCode> = codes
                .into_iter()
                .enumerate()
                .map(|(index, code)| {
                    let numbered = AuthorizationCode {
                        code: format!("code-{index}"),
                        request_id: format!("request-{index}"),
                        ..code
                    };
                    (numbered.code.clone(), numbered)
                })
                .collect();
            for code in issued.values() {
                store.write(|tx| tx.issue_authorization_code(code)).expect("issue");
            }

            let deleted = store
                .write(|tx| tx.delete_every_authorization_code())
                .expect("delete");

            prop_assert_eq!(deleted, issued.len());
            for code in issued.keys() {
                prop_assert!(store
                    .write(|tx| tx.redeem_authorization_code(code))
                    .expect("redeem")
                    .is_none());
            }
        }
    }

    /// Redemption is destructive and single-winner: the first call returns the
    /// row, the second sees `None` (RFC 6749 §10.5).
    #[test]
    fn redeem_returns_the_row_exactly_once() {
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        let now = chrono::Utc::now();
        let code = AuthorizationCode {
            code: "the-code".to_string(),
            request_id: "req-1".to_string(),
            client_id: "client-a".to_string(),
            redirect_uri: url::Url::parse("https://example.com/cb").expect("url"),
            code_challenge: "c".repeat(43),
            granted_scopes: vec!["read".to_string()],
            patient: None,
            issued_at: now,
            expires_at: now + chrono::Duration::seconds(60),
            sid: "sid-1".to_owned(),
        };
        store
            .write(|tx| tx.issue_authorization_code(&code))
            .expect("issue");
        let first = store
            .write(|tx| tx.redeem_authorization_code("the-code"))
            .expect("redeem")
            .expect("first redemption wins");
        assert_eq!(first, code);
        assert!(
            store
                .write(|tx| tx.redeem_authorization_code("the-code"))
                .expect("redeem again")
                .is_none(),
            "second redemption must lose",
        );
    }

    /// The retention delete is a strict `<` on the cutoff the policy hands
    /// down: a code past it goes, one still inside the window stays, and an
    /// unexpired code is never in range. Only abandoned codes ever reach here —
    /// redemption deletes the row as it consumes it.
    #[test]
    fn delete_expired_codes_respects_the_cutoff() {
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        let now = chrono::Utc::now();
        let sample = |name: &str, expires_at| AuthorizationCode {
            code: name.to_string(),
            request_id: format!("req-{name}"),
            client_id: "client-a".to_string(),
            redirect_uri: url::Url::parse("https://example.com/cb").expect("url"),
            code_challenge: "c".repeat(43),
            granted_scopes: vec!["read".to_string()],
            patient: None,
            issued_at: now - chrono::Duration::minutes(1),
            expires_at,
            sid: "sid-1".to_owned(),
        };
        for code in [
            sample("old", now - chrono::Duration::days(8)),
            sample("recent", now - chrono::Duration::days(6)),
            sample("live", now + chrono::Duration::minutes(1)),
        ] {
            store
                .write(|tx| tx.issue_authorization_code(&code))
                .expect("issue");
        }

        let purged = store
            .write(|tx| {
                tx.delete_authorization_codes_expired_before(now - chrono::Duration::days(7))
            })
            .expect("delete");

        assert_eq!(purged, 1);
        assert!(store
            .read(|tx| tx.authorization_code_by_request_id("req-old"))
            .expect("query")
            .is_none());
        assert!(store
            .read(|tx| tx.authorization_code_by_request_id("req-recent"))
            .expect("query")
            .is_some());
        assert!(store
            .read(|tx| tx.authorization_code_by_request_id("req-live"))
            .expect("query")
            .is_some());
    }

    /// The [`UrlText`](crate::db::shared::UrlText) mapping on `redirect_uri` rejects
    /// a stored value that no longer parses as a URL as a typed read error, never a
    /// panic — a tampered redirect target can't decode to a valid-looking `Url`.
    #[test]
    fn corrupt_redirect_uri_is_a_typed_read_error() {
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        let now = chrono::Utc::now();
        let code = AuthorizationCode {
            code: "the-code".to_string(),
            request_id: "req-1".to_string(),
            client_id: "client-a".to_string(),
            redirect_uri: url::Url::parse("https://example.com/cb").expect("url"),
            code_challenge: "c".repeat(43),
            granted_scopes: vec!["read".to_string()],
            patient: None,
            issued_at: now,
            expires_at: now + chrono::Duration::seconds(60),
            sid: "sid-1".to_owned(),
        };
        store
            .write(|tx| tx.issue_authorization_code(&code))
            .expect("issue");
        let mut conn = store.pool().get().expect("check out a connection");
        diesel::sql_query(
            "UPDATE authorization_codes SET redirect_uri = 'not a url' WHERE code = 'the-code'",
        )
        .execute(&mut conn)
        .expect("tamper the stored row");
        drop(conn);
        assert!(
            store
                .read(|tx| tx.authorization_code_by_request_id("req-1"))
                .is_err(),
            "a corrupt redirect_uri must surface as a typed read error",
        );
    }
}
