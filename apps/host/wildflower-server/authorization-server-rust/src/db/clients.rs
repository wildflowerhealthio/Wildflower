//! `clients` — the registered OAuth clients, loaded and stored as
//! [`Client`]: the [`ClientsTx`] primitives on [`SqliteGrantTx`].

use chrono::{DateTime, Duration, Utc};
use diesel::expression::AsExpression;
use diesel::prelude::*;
use diesel::sql_types::{BigInt, Nullable, Text};
use diesel::sqlite::Sqlite;
use url::Url;

use crate::db::grant_store::SqliteGrantTx;
use crate::db::shared::{json_text_column, text_enum_column, UrlText};
use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::client::{
    AllowedGrantType, Client, ClientKind, RefreshPolicy, RegistrationSource,
};
use crate::domain::grant_store::ClientsTx;

diesel::table! {
    clients (client_id) {
        client_id -> Text,
        name -> Text,
        kind -> Text,
        redirect_uris -> Text,
        allowed_scopes -> Text,
        allowed_grant_types -> Text,
        secret_hash -> Nullable<Text>,
        registered_at -> TimestamptzSqlite,
        disabled_at -> Nullable<TimestamptzSqlite>,
        registration_source -> Text,
        refresh_idle_ttl_seconds -> Nullable<BigInt>,
        refresh_max_ttl_seconds -> Nullable<BigInt>,
        refresh_ends_with_browser_session -> Bool,
        software_id -> Nullable<Text>,
        initiate_login_uri -> Nullable<Text>,
        logo_uri -> Nullable<Text>,
    }
}

json_text_column!(
    /// A client's `redirect_uris` allowlist as a JSON TEXT column — an array of
    /// absolute URL strings.
    JsonUrls,
    Vec<Url>
);
json_text_column!(
    /// A client's `allowed_grant_types` as a JSON TEXT column (the wire
    /// `grant_type` strings, per [`AllowedGrantType`]'s serde renames).
    JsonAllowedGrantTypes,
    Vec<AllowedGrantType>
);

// The client `kind` discriminant, stored as its strum wire string. Only the
// client binds it, so its mapping lives here rather than in `db::shared`.
text_enum_column!(ClientKind);

// Who defines the registration, stored as its strum wire string.
text_enum_column!(RegistrationSource);

/// An optional length of time as a nullable INTEGER column of whole seconds:
/// a [`RefreshPolicy`](crate::domain::client::RefreshPolicy) limit, `NULL`
/// for none. A stored count too large for a [`Duration`] is a read error, not
/// a panic.
#[derive(Debug)]
pub struct OptionalSeconds(Option<Duration>);

impl From<Option<Duration>> for OptionalSeconds {
    fn from(limit: Option<Duration>) -> Self {
        Self(limit)
    }
}

impl From<OptionalSeconds> for Option<Duration> {
    fn from(column: OptionalSeconds) -> Self {
        column.0
    }
}

impl AsExpression<Nullable<BigInt>> for OptionalSeconds {
    type Expression = <Option<i64> as AsExpression<Nullable<BigInt>>>::Expression;

    fn as_expression(self) -> Self::Expression {
        AsExpression::<Nullable<BigInt>>::as_expression(self.0.map(|limit| limit.num_seconds()))
    }
}

impl Queryable<Nullable<BigInt>, Sqlite> for OptionalSeconds {
    type Row = Option<i64>;

    fn build(seconds: Option<i64>) -> diesel::deserialize::Result<Self> {
        seconds
            .map(|seconds| {
                Duration::try_seconds(seconds)
                    .ok_or_else(|| format!("{seconds} seconds is out of range").into())
            })
            .transpose()
            .map(Self)
    }
}

/// A URL a client may leave out as a nullable TEXT column, `NULL` for none. A
/// stored text that isn't a URL is a read error, not a panic.
#[derive(Debug)]
pub struct OptionalUrl(Option<Url>);

impl From<Option<Url>> for OptionalUrl {
    fn from(url: Option<Url>) -> Self {
        Self(url)
    }
}

impl From<OptionalUrl> for Option<Url> {
    fn from(column: OptionalUrl) -> Self {
        column.0
    }
}

impl AsExpression<Nullable<Text>> for OptionalUrl {
    type Expression = <Option<UrlText> as AsExpression<Nullable<Text>>>::Expression;

    fn as_expression(self) -> Self::Expression {
        AsExpression::<Nullable<Text>>::as_expression(self.0.map(UrlText))
    }
}

impl Queryable<Nullable<Text>, Sqlite> for OptionalUrl {
    type Row = Option<UrlText>;

    fn build(url: Option<UrlText>) -> diesel::deserialize::Result<Self> {
        Ok(Self(url.map(Url::from)))
    }
}

impl ClientsTx for SqliteGrantTx<'_> {
    /// Look up a registered client by its `client_id`, or `None` when absent.
    fn client_by_id(
        &mut self,
        client_id: &str,
    ) -> Result<Option<Client>, AuthorizationServerError> {
        let conn = &mut *self.conn;
        clients::table
            .find(client_id)
            .select(Client::as_select())
            .first(conn)
            .optional()
            .map_err(|e| AuthorizationServerError::infrastructure("client_by_id failed", e))
    }

    /// The ids of the clients whose `software_id` is `software_id`, ordered
    /// by `client_id`.
    fn client_ids_with_software_id(
        &mut self,
        software_id: &str,
    ) -> Result<Vec<String>, AuthorizationServerError> {
        let conn = &mut *self.conn;
        clients::table
            .filter(clients::software_id.eq(software_id))
            .order(clients::client_id.asc())
            .select(clients::client_id)
            .load(conn)
            .map_err(|e| {
                AuthorizationServerError::infrastructure("client_ids_with_software_id failed", e)
            })
    }

    /// One read of the client's `disabled_at`; a client with no row reads as
    /// enabled.
    fn is_client_disabled(&mut self, client_id: &str) -> Result<bool, AuthorizationServerError> {
        let conn = &mut *self.conn;
        let disabled_at = clients::table
            .find(client_id)
            .select(clients::disabled_at)
            .first::<Option<DateTime<Utc>>>(conn)
            .optional()
            .map_err(|e| {
                AuthorizationServerError::infrastructure("is_client_disabled failed", e)
            })?;
        Ok(disabled_at.flatten().is_some())
    }

    /// Every registered client, ordered by `client_id`.
    fn list_clients(&mut self) -> Result<Vec<Client>, AuthorizationServerError> {
        let conn = &mut *self.conn;
        clients::table
            .order(clients::client_id.asc())
            .select(Client::as_select())
            .load(conn)
            .map_err(|e| AuthorizationServerError::infrastructure("list_clients failed", e))
    }

    /// Set or clear a client's `disabled_at`, returning whether a row matched. Only
    /// the one column is written, so the client's registration (redirects, scopes,
    /// secret, `registered_at`) survives a disable → enable round trip unchanged.
    fn set_client_disabled(
        &mut self,
        client_id: &str,
        disabled_at: Option<DateTime<Utc>>,
    ) -> Result<bool, AuthorizationServerError> {
        let conn = &mut *self.conn;
        let updated = diesel::update(clients::table.find(client_id))
            .set(clients::disabled_at.eq(disabled_at))
            .execute(conn)
            .map_err(|e| {
                AuthorizationServerError::infrastructure("set_client_disabled failed", e)
            })?;
        Ok(updated > 0)
    }

    /// Write a client's three refresh columns, returning whether a row matched.
    /// Only those columns are written.
    fn set_client_refresh_policy(
        &mut self,
        client_id: &str,
        refresh_policy: &RefreshPolicy,
    ) -> Result<bool, AuthorizationServerError> {
        let conn = &mut *self.conn;
        let updated = diesel::update(clients::table.find(client_id))
            .set((
                clients::refresh_idle_ttl_seconds
                    .eq(OptionalSeconds::from(refresh_policy.idle_ttl)),
                clients::refresh_max_ttl_seconds.eq(OptionalSeconds::from(refresh_policy.max_ttl)),
                clients::refresh_ends_with_browser_session
                    .eq(refresh_policy.ends_with_browser_session),
            ))
            .execute(conn)
            .map_err(|e| {
                AuthorizationServerError::infrastructure("set_client_refresh_policy failed", e)
            })?;
        Ok(updated > 0)
    }

    /// Insert a client, or update its registration fields if one with the
    /// same `client_id` already exists. Used by the seeding every boot runs,
    /// so a seeded client's definition always matches the code, and by the
    /// grant recorder's trust-on-first-use registration. Uses `ON CONFLICT …
    /// DO UPDATE`, so it never deletes the row and preserves `registered_at`,
    /// `disabled_at`, `software_id`, the launch address, the logo and the
    /// refresh policy — the original registration time, any admin disable,
    /// what it was registered with and the Owner's refresh limits survive rather than
    /// being reset.
    fn upsert_client(&mut self, client: &Client) -> Result<(), AuthorizationServerError> {
        let conn = &mut *self.conn;
        use diesel::upsert::excluded;
        diesel::insert_into(clients::table)
            .values(client.clone())
            .on_conflict(clients::client_id)
            .do_update()
            .set((
                clients::name.eq(excluded(clients::name)),
                clients::kind.eq(excluded(clients::kind)),
                clients::redirect_uris.eq(excluded(clients::redirect_uris)),
                clients::allowed_scopes.eq(excluded(clients::allowed_scopes)),
                clients::allowed_grant_types.eq(excluded(clients::allowed_grant_types)),
                clients::secret_hash.eq(excluded(clients::secret_hash)),
                clients::registration_source.eq(excluded(clients::registration_source)),
            ))
            .execute(conn)
            .map_err(|e| AuthorizationServerError::infrastructure("upsert_client failed", e))?;
        Ok(())
    }

    /// Insert a client; a row already holding its `client_id` fails the
    /// primary key.
    fn insert_client(&mut self, client: &Client) -> Result<(), AuthorizationServerError> {
        let conn = &mut *self.conn;
        diesel::insert_into(clients::table)
            .values(client.clone())
            .execute(conn)
            .map_err(|e| AuthorizationServerError::infrastructure("insert_client failed", e))?;
        Ok(())
    }

    /// Write `client`'s `name`, `software_id`, `initiate_login_uri` and
    /// `logo_uri`, returning whether a row matched. Only those columns are
    /// written.
    fn set_client_description(
        &mut self,
        client: &Client,
    ) -> Result<bool, AuthorizationServerError> {
        let conn = &mut *self.conn;
        let updated = diesel::update(clients::table.find(&client.client_id))
            .set((
                clients::name.eq(&client.name),
                clients::software_id.eq(&client.software_id),
                clients::initiate_login_uri
                    .eq(OptionalUrl::from(client.initiate_login_uri.clone())),
                clients::logo_uri.eq(OptionalUrl::from(client.logo_uri.clone())),
            ))
            .execute(conn)
            .map_err(|e| {
                AuthorizationServerError::infrastructure("set_client_description failed", e)
            })?;
        Ok(updated > 0)
    }

    /// Delete a client's row, returning whether one matched.
    fn delete_client(&mut self, client_id: &str) -> Result<bool, AuthorizationServerError> {
        let conn = &mut *self.conn;
        let deleted = diesel::delete(clients::table.find(client_id))
            .execute(conn)
            .map_err(|e| AuthorizationServerError::infrastructure("delete_client failed", e))?;
        Ok(deleted > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::test_support::{arb_opt_timestamp, arb_timestamp, arb_url};
    use crate::db::SqliteGrantStore;
    use crate::domain::client::{AllowedGrantType, ClientKind};
    use crate::domain::grant_store::*;
    use crate::domain::host_ensured_client::{AUTHORIZATION_APP_SCOPES, LAUNCHER_SCOPES};
    use proptest::prelude::*;

    /// A client with every field drawn independently: public or confidential,
    /// server-defined or trusted on first use, disabled or not, with or
    /// without a `software_id`, a launch address and a logo.
    fn arb_client() -> impl Strategy<Value = Client> {
        (
            "[a-zA-Z0-9_-]{1,32}",
            "[ -~]{0,48}",
            prop_oneof![Just(ClientKind::Public), Just(ClientKind::Confidential)],
            prop::collection::vec(arb_url(), 1..4),
            prop::collection::vec("[a-z][a-z0-9_]{0,15}", 0..5),
            prop::option::of("[0-9a-f]{64}"),
            arb_timestamp(),
            arb_opt_timestamp(),
            prop_oneof![
                Just(RegistrationSource::ServerDefined),
                Just(RegistrationSource::TrustedOnFirstUse)
            ],
            arb_refresh_policy(),
            // What the app says of itself, together: a strategy tuple holds
            // twelve at most.
            (
                prop::option::of("[a-z0-9-]{1,36}"),
                prop::option::of(arb_url()),
                prop::option::of(arb_url()),
            ),
        )
            .prop_map(
                |(
                    client_id,
                    name,
                    kind,
                    redirect_uris,
                    allowed_scopes,
                    secret_hash,
                    registered_at,
                    disabled_at,
                    registration_source,
                    refresh_policy,
                    (software_id, initiate_login_uri, logo_uri),
                )| Client {
                    client_id,
                    name,
                    kind,
                    redirect_uris,
                    allowed_scopes,
                    allowed_grant_types: AllowedGrantType::ALL.to_vec(),
                    secret_hash,
                    registered_at,
                    disabled_at,
                    registration_source,
                    software_id,
                    initiate_login_uri,
                    logo_uri,
                    refresh_policy,
                },
            )
    }

    /// A refresh policy with each limit present or not, in whole seconds from
    /// one second up to the ceiling.
    fn arb_refresh_policy() -> impl Strategy<Value = RefreshPolicy> {
        let arb_limit = || {
            prop::option::of(
                (1..=crate::domain::refresh_token::REFRESH_TOKEN_FAMILY_CEILING.num_seconds())
                    .prop_map(Duration::seconds),
            )
        };
        (arb_limit(), arb_limit(), any::<bool>()).prop_map(
            |(idle_ttl, max_ttl, ends_with_browser_session)| RefreshPolicy {
                idle_ttl,
                max_ttl,
                ends_with_browser_session,
            },
        )
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(48))]

        /// Any client upserted into a fresh store reads back by its id exactly as
        /// written.
        #[test]
        fn upsert_and_fetch_round_trip(client in arb_client()) {
            let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
            store.write(|tx| tx.upsert_client(&client)).expect("upsert");
            let fetched = store
                .read(|tx| tx.client_by_id(&client.client_id))
                .expect("query")
                .expect("row present");
            prop_assert_eq!(fetched, client);
        }
    }

    /// The migrations seed a fixed set of clients, so the list/disable
    /// properties run against the delta the test itself upserts.
    fn seeded_client_ids(store: &SqliteGrantStore) -> Vec<String> {
        store
            .read(|tx| tx.list_clients())
            .expect("list seeded clients")
            .into_iter()
            .map(|c| c.client_id)
            .collect()
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(32))]

        /// `list_clients` returns every stored row — the migration seeds plus
        /// whatever was upserted — exactly once each, sorted by `client_id`, with
        /// each upserted row decoding back unchanged.
        #[test]
        fn list_clients_returns_every_row_sorted_by_id(
            upserted in prop::collection::vec(arb_client(), 0..6),
        ) {
            let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
            let mut expected: std::collections::BTreeMap<String, Client> = store
                .read(|tx| tx.list_clients())
                .expect("list seeds")
                .into_iter()
                .map(|c| (c.client_id.clone(), c))
                .collect();
            for client in &upserted {
                // Fresh ids only: a repeat upsert keeps the first row's
                // `registered_at` / `disabled_at` by design, which is
                // `upsert_client`'s property, not this one's.
                if !expected.contains_key(&client.client_id) {
                    store.write(|tx| tx.upsert_client(client)).expect("upsert");
                    expected.insert(client.client_id.clone(), client.clone());
                }
            }

            let listed = store.read(|tx| tx.list_clients()).expect("list");
            prop_assert_eq!(listed, expected.into_values().collect::<Vec<_>>());
        }

        /// Setting then clearing `disabled_at` touches only that column: every
        /// other field of the row reads back exactly as registered, and the
        /// stamp itself reads back as written at each step.
        #[test]
        fn set_client_disabled_round_trips_only_the_stamp(
            client in arb_client(),
            stamp in arb_timestamp(),
        ) {
            let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
            // A seeded id would keep the seed's policy on upsert; use a fresh one.
            prop_assume!(!seeded_client_ids(&store).contains(&client.client_id));
            store.write(|tx| tx.upsert_client(&client)).expect("upsert");

            prop_assert!(store.write(|tx| tx.set_client_disabled(&client.client_id, Some(stamp))).expect("disable"));
            let disabled = store.read(|tx| tx.client_by_id(&client.client_id)).expect("query").expect("row");
            prop_assert_eq!(&disabled, &Client { disabled_at: Some(stamp), ..client.clone() });

            prop_assert!(store.write(|tx| tx.set_client_disabled(&client.client_id, None)).expect("enable"));
            let enabled = store.read(|tx| tx.client_by_id(&client.client_id)).expect("query").expect("row");
            prop_assert_eq!(enabled, Client { disabled_at: None, ..client });
        }

        /// An id with no row reports `false` and creates nothing.
        #[test]
        fn set_client_disabled_on_an_unknown_id_is_a_miss(
            client_id in "[a-zA-Z0-9_-]{1,32}",
            stamp in arb_opt_timestamp(),
        ) {
            let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
            let before = seeded_client_ids(&store);
            prop_assume!(!before.contains(&client_id));
            prop_assert!(!store.write(|tx| tx.set_client_disabled(&client_id, stamp)).expect("update"));
            prop_assert_eq!(seeded_client_ids(&store), before);
        }
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(32))]

        /// A client inserted under a fresh id reads back exactly as written;
        /// inserting it again fails and leaves the first row.
        #[test]
        fn insert_client_round_trips_and_refuses_a_taken_id(client in arb_client()) {
            let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
            prop_assume!(!seeded_client_ids(&store).contains(&client.client_id));
            store.write(|tx| tx.insert_client(&client)).expect("insert");
            let renamed = Client { name: format!("{} again", client.name), ..client.clone() };
            prop_assert!(store.write(|tx| tx.insert_client(&renamed)).is_err());
            let fetched = store.read(|tx| tx.client_by_id(&client.client_id)).expect("query");
            prop_assert_eq!(fetched, Some(client));
        }

        /// Setting what a client says of itself writes its name,
        /// `software_id`, launch address and logo and no other column,
        /// clearing one with `None`; deleting it removes the row. Each
        /// reports a miss for an id with no row.
        #[test]
        fn set_description_then_delete(client in arb_client(), other in arb_client()) {
            let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
            prop_assume!(!seeded_client_ids(&store).contains(&client.client_id));
            store.write(|tx| tx.insert_client(&client)).expect("insert");

            let described = Client { client_id: client.client_id.clone(), ..other.clone() };
            prop_assert!(store
                .write(|tx| tx.set_client_description(&described))
                .expect("update"));
            let fetched = store.read(|tx| tx.client_by_id(&client.client_id)).expect("query");
            prop_assert_eq!(fetched, Some(Client {
                name: other.name,
                software_id: other.software_id,
                initiate_login_uri: other.initiate_login_uri,
                logo_uri: other.logo_uri,
                ..client.clone()
            }));

            prop_assert!(store.write(|tx| tx.delete_client(&client.client_id)).expect("delete"));
            prop_assert_eq!(store.read(|tx| tx.client_by_id(&client.client_id)).expect("query"), None);
            prop_assert!(!store.write(|tx| tx.delete_client(&client.client_id)).expect("delete"));
            prop_assert!(!store
                .write(|tx| tx.set_client_description(&client))
                .expect("update"));
        }
    }

    /// The clients found for a `software_id` are the one registered with it
    /// and no other, and the store refuses a second client with it.
    #[test]
    fn client_ids_with_software_id_are_the_client_registered_with_it() {
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        let client_with = |client_id, software_id: Option<&str>| Client {
            software_id: software_id.map(str::to_owned),
            ..crate::domain::test_fake::client(client_id, &["openid"])
        };
        for client in [
            client_with("c1", Some("entry")),
            client_with("c2", Some("other-entry")),
            client_with("c3", None),
            client_with("c4", None),
        ] {
            store.write(|tx| tx.insert_client(&client)).expect("insert");
        }

        let client_ids_with = |software_id| {
            store
                .read(|tx| tx.client_ids_with_software_id(software_id))
                .expect("query")
        };
        assert_eq!(
            [
                client_ids_with("entry"),
                client_ids_with("other-entry"),
                client_ids_with("unregistered-entry"),
            ],
            [vec!["c1"], vec!["c2"], vec![]]
        );
        assert!(
            store
                .write(|tx| tx.insert_client(&client_with("c5", Some("entry"))))
                .is_err(),
            "a second client with a software_id is refused"
        );
    }

    /// Upserting an existing client updates its name and registration in
    /// place but keeps its first `registered_at`, the Owner's disable, its
    /// `software_id`, launch address and logo, and its refresh policy.
    #[test]
    fn upsert_updates_registration_but_preserves_registered_at_disable_and_refresh_policy() {
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        let registered_at = chrono::DateTime::from_timestamp(1_000, 0).unwrap();
        let disabled_at = chrono::DateTime::from_timestamp(1_500, 0).unwrap();
        let mut client = Client {
            client_id: "c1".to_string(),
            name: "First".to_string(),
            kind: ClientKind::Public,
            redirect_uris: vec![],
            allowed_scopes: vec!["openid".to_string()],
            allowed_grant_types: AllowedGrantType::ALL.to_vec(),
            secret_hash: None,
            registered_at,
            disabled_at: Some(disabled_at),
            registration_source: RegistrationSource::TrustedOnFirstUse,
            software_id: Some("catalog-entry".to_string()),
            initiate_login_uri: Some(Url::parse("https://app.example/launch").unwrap()),
            logo_uri: Some(Url::parse("https://app.example/logo.png").unwrap()),
            refresh_policy: RefreshPolicy {
                idle_ttl: Some(Duration::minutes(30)),
                max_ttl: None,
                ends_with_browser_session: true,
            },
        };
        let first_refresh_policy = client.refresh_policy;
        store.write(|tx| tx.upsert_client(&client)).expect("insert");

        // Re-seed with drifted policy, a newer registered_at, and disabled_at
        // cleared: the policy fields update, but registration time and the admin
        // disable are preserved (the row is updated in place, never resurrected).
        client.name = "Renamed".to_string();
        client.allowed_scopes = vec!["system/*.cruds".to_string()];
        client.registered_at = chrono::DateTime::from_timestamp(2_000, 0).unwrap();
        client.disabled_at = None;
        client.registration_source = RegistrationSource::ServerDefined;
        client.software_id = None;
        client.initiate_login_uri = None;
        client.logo_uri = None;
        client.refresh_policy = RefreshPolicy {
            idle_ttl: None,
            max_ttl: Some(Duration::days(1)),
            ends_with_browser_session: false,
        };
        store.write(|tx| tx.upsert_client(&client)).expect("update");

        let fetched = store
            .read(|tx| tx.client_by_id("c1"))
            .expect("query")
            .expect("row present");
        assert_eq!(fetched.name, "Renamed");
        assert_eq!(fetched.allowed_scopes, vec!["system/*.cruds".to_string()]);
        assert_eq!(fetched.registered_at, registered_at);
        assert_eq!(fetched.disabled_at, Some(disabled_at));
        assert_eq!(
            fetched.registration_source,
            RegistrationSource::ServerDefined,
            "seeding marks the rows it owns server-defined"
        );
        assert_eq!(fetched.software_id, Some("catalog-entry".to_string()));
        assert_eq!(
            [fetched.initiate_login_uri, fetched.logo_uri],
            [
                Url::parse("https://app.example/launch").ok(),
                Url::parse("https://app.example/logo.png").ok()
            ]
        );
        assert_eq!(
            fetched.refresh_policy, first_refresh_policy,
            "only the Owner changes a refresh policy"
        );
    }

    /// Setting a refresh policy writes exactly the three refresh columns,
    /// clearing a limit to `NULL`, and reports a miss for an unknown id.
    #[test]
    fn set_client_refresh_policy_writes_only_the_policy() {
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        let registered = Client {
            refresh_policy: RefreshPolicy {
                idle_ttl: Some(Duration::hours(2)),
                max_ttl: Some(Duration::days(7)),
                ends_with_browser_session: false,
            },
            registered_at: chrono::DateTime::from_timestamp(1_000, 0).unwrap(),
            ..crate::domain::test_fake::client("app", &["openid"])
        };
        store
            .write(|tx| tx.upsert_client(&registered))
            .expect("insert");
        let changed_policy = RefreshPolicy {
            idle_ttl: None,
            max_ttl: Some(Duration::days(30)),
            ends_with_browser_session: true,
        };

        assert!(store
            .write(|tx| tx.set_client_refresh_policy("app", &changed_policy))
            .expect("update"));
        assert!(!store
            .write(|tx| tx.set_client_refresh_policy("ghost", &changed_policy))
            .expect("update"));
        assert_eq!(
            store.read(|tx| tx.client_by_id("app")).expect("read"),
            Some(Client {
                refresh_policy: changed_policy,
                ..registered
            })
        );
    }

    /// The clients a fresh database holds before boot-time seeding: the
    /// launcher's (`0012`), Wildflower Authorization's (`0031`), Server Docs'
    /// (`0007`), WatchLifts' settings page's (`0052`) and the App Catalog's
    /// (`0059`), each as later
    /// migrations leave it. An app the App Catalog lists has none (`0057`
    /// removes the rows earlier migrations seeded): its client is created when
    /// the Owner adds it or approves its first sign-in. Every hand-written row
    /// decodes back to a valid `Client`, the guard that the SQL seeds' JSON
    /// columns and `registered_at` text stay in the shape the read path parses.
    #[test]
    fn migrations_seed_only_the_clients_no_public_catalog_lists() {
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        let clients = store
            .read(|tx| tx.list_clients())
            .expect("query (a decode failure surfaces here)");
        let client_ids: Vec<&str> = clients.iter().map(|c| c.client_id.as_str()).collect();
        assert_eq!(
            client_ids,
            [
                "03a513940b52f8c2649a5366d1a26d19",
                "41525769337d543d1206bfcca47f2e99",
                "664a01e8614050cd82ffe90350b81413",
                "7277e898bee8ac81ea44788236e619a5",
                "bd9c825b55b0b3e30e798f0831c8596b",
            ]
        );
        for client in clients {
            assert_eq!(client.kind, ClientKind::Public, "{}", client.client_id);
            assert_eq!(client.secret_hash, None, "{}", client.client_id);
        }

        // The server-docs API console is a standalone-launch client, so it is
        // registered with the MAXIMAL scope vocabulary and narrowed at consent
        // (`grantable_scopes` clamps an approval to requested ∧ allowed). The
        // three wildcards can't be collapsed further: `wildflower/launch` is a
        // *known* scope no wildcard covers, and the FHIR and Wildflower resource
        // grammars are disjoint.
        let docs = store
            .read(|tx| tx.client_by_id("664a01e8614050cd82ffe90350b81413"))
            .unwrap()
            .unwrap();
        assert_eq!(
            docs.redirect_uris,
            vec![
                url::Url::parse("https://server-docs.wildflowerhealth.io/")
                    .expect("a valid absolute redirect"),
                url::Url::parse("https://wildflowerhealth.io/server-docs/")
                    .expect("a valid absolute redirect"),
            ],
        );
        assert_eq!(
            docs.allowed_scopes,
            vec![
                "openid".to_string(),
                "profile".to_string(),
                "fhirUser".to_string(),
                "launch".to_string(),
                "launch/patient".to_string(),
                "offline_access".to_string(),
                "wildflower/launch".to_string(),
                "system/*.cruds".to_string(),
                "wildflower/*.cruds".to_string(),
            ],
        );
        // Every scope the console might request is genuinely covered by what it
        // is allowed — the property the migration's comment claims, checked
        // against the live grammar rather than by eye.
        for requested in [
            "patient/Observation.read",
            "user/Patient.rs",
            "system/*.read",
            "system/MedicationRequest.cruds",
            "wildflower/Grant.r",
            "wildflower/RequestLog.cruds",
            "wildflower/launch",
            "offline_access",
        ] {
            assert!(
                docs.allowed_scopes.iter().any(|allowed| {
                    wildflowerhealthio_scopes::allowed_scope_covers(allowed, requested)
                }),
                "the console's allowed scopes must cover {requested}",
            );
        }
        // The launcher (`apps/launcher/launcher-web`'s `main-web` build), seeded
        // by `0012`, re-keyed to a random id and renamed by `0026`. Its scopes
        // are pinned to the app by
        // `migrations_narrow_the_launcher_client_to_the_apps_own_scopes`.
        let web_client = store
            .read(|tx| tx.client_by_id("03a513940b52f8c2649a5366d1a26d19"))
            .unwrap()
            .unwrap();
        assert_eq!(web_client.name, "Wildflower Launcher");
        assert_eq!(
            web_client.allowed_grant_types,
            vec![
                AllowedGrantType::AuthorizationCode,
                AllowedGrantType::RefreshToken,
            ],
        );
        // Absolute entries only, each the app ROOT (`0013` replaced 0012's
        // `/home`; `0026` moved it to `/launcher/`; `0037` added the app's own
        // origin in front): the web UI is a SPA on browser history, so
        // `redirectUriForRoute` derives the served root per origin (the
        // directory form would vary by whichever section the reader signed in
        // from), and the reader's destination rides the client's pending record.
        // Any other origin the build runs at is trusted on first use through the
        // consent prompt, so these entries are the published addresses only.
        assert_eq!(
            web_client.redirect_uris,
            vec![
                url::Url::parse("https://launcher.wildflowerhealth.io/")
                    .expect("a valid absolute redirect"),
                url::Url::parse("https://wildflowerhealth.io/launcher/")
                    .expect("a valid absolute redirect"),
            ],
        );
    }

    /// WatchLifts' settings page's client (`0052`, widened by `0053`) returns
    /// to the page's published root, allowed exactly the scopes the page asks
    /// for: its `WATCH_LIFTS_SCOPE` and client id are read out of `config.ts`,
    /// the one place the page writes them.
    #[test]
    fn migrations_seed_the_watch_lifts_client_with_the_page_s_own_scopes() {
        const WATCH_LIFTS_CONFIG_TS: &str = include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../../apps/watch-lifts/watch-lifts-web/src/config.ts"
        ));
        const WATCH_LIFTS_CLIENT_ID: &str = "41525769337d543d1206bfcca47f2e99";
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        let client = store
            .read(|tx| tx.client_by_id(WATCH_LIFTS_CLIENT_ID))
            .expect("query")
            .expect("0052 seeds the WatchLifts client");

        assert!(
            WATCH_LIFTS_CONFIG_TS.contains(&format!("'{WATCH_LIFTS_CLIENT_ID}'")),
            "apps/watch-lifts/watch-lifts-web/src/config.ts must sign in as {WATCH_LIFTS_CLIENT_ID}",
        );
        // The formatter breaks the declaration after `=`, so the scope string
        // is matched alone, between its quotes.
        let scope_string = format!("'{}'", client.allowed_scopes.join(" "));
        assert!(
            WATCH_LIFTS_CONFIG_TS.contains("const WATCH_LIFTS_SCOPE =")
                && WATCH_LIFTS_CONFIG_TS.contains(&scope_string),
            "apps/watch-lifts/watch-lifts-web/src/config.ts must declare WATCH_LIFTS_SCOPE as exactly {scope_string}",
        );
        assert_eq!(
            client.redirect_uris,
            vec![url::Url::parse("https://watch-lifts.wildflowerhealth.io/")
                .expect("a valid absolute redirect")],
        );
    }

    /// Wildflower Authorization's client (`0031`) is a public PKCE client
    /// returning to the app's published root (its own origin, added by `0037`,
    /// and its path on `wildflowerhealth.io`), allowed exactly the scopes the
    /// app asks for (widened by `0041` and `0062`): the boot path's
    /// `AUTHORIZATION_APP_SCOPES`, which `domain::host_ensured_client`'s
    /// tests hold to the app's `src/config.ts`, so the row can't drift from
    /// it unnoticed.
    #[test]
    fn migrations_seed_the_authorization_web_client_with_the_apps_own_scopes() {
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        let client = store
            .read(|tx| tx.client_by_id(crate::AUTHORIZATION_APP_CLIENT_ID))
            .expect("query (a decode failure surfaces here)")
            .expect("0031 seeds the Wildflower Authorization client");

        assert_eq!(client.name, "Wildflower Authorization");
        assert_eq!(client.kind, ClientKind::Public);
        assert!(client.secret_hash.is_none());
        assert_eq!(client.disabled_at, None);
        assert_eq!(
            client.redirect_uris,
            vec![
                url::Url::parse("https://authorization.wildflowerhealth.io/")
                    .expect("a valid absolute redirect"),
                url::Url::parse("https://wildflowerhealth.io/authorization/")
                    .expect("a valid absolute redirect"),
            ],
        );
        assert_eq!(client.allowed_scopes, AUTHORIZATION_APP_SCOPES);
        assert_eq!(
            client.allowed_grant_types,
            vec![
                AllowedGrantType::AuthorizationCode,
                AllowedGrantType::RefreshToken,
            ],
        );
    }

    /// The launcher's client (`0012`, narrowed by `0032`) allows exactly the
    /// scopes the launcher asks for: the boot path's `LAUNCHER_SCOPES`, which
    /// `domain::host_ensured_client`'s tests hold to the app's
    /// `src/sign-in.ts`. The client is
    /// trusted on first use, so the request is what bounds it, and a row wider
    /// than the request would be a ceiling nothing uses.
    #[test]
    fn migrations_narrow_the_launcher_client_to_the_apps_own_scopes() {
        let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
        let client = store
            .read(|tx| tx.client_by_id(crate::LAUNCHER_CLIENT_ID))
            .expect("query (a decode failure surfaces here)")
            .expect("0012 seeds the launcher client");

        assert_eq!(client.allowed_scopes, LAUNCHER_SCOPES);
    }

    /// Each of the client row's custom column mappings rejects an out-of-domain
    /// stored value on read as a typed diesel error, never a panic: the JSON TEXT
    /// newtypes ([`JsonUrls`](super::JsonUrls) / [`JsonStrings`](crate::db::shared::JsonStrings)
    /// / [`JsonAllowedGrantTypes`](super::JsonAllowedGrantTypes)) on malformed JSON
    /// or an unknown enum member, and the [`ClientKind`] text-enum mapping on an
    /// unknown discriminant. A row tampered via raw SQL surfaces at the
    /// `client_by_id` read boundary as `Err`, so a corrupt row can never silently
    /// decode to a wrong-but-valid client.
    #[test]
    fn stored_columns_reject_corrupt_values() {
        const SEEDED: &str = "41525769337d543d1206bfcca47f2e99";
        // `column = bad_value` tampered onto the migration-seeded
        // WatchLifts row, each asserted to fail the read.
        for (column, bad_value) in [
            ("redirect_uris", "not json"),        // JsonUrls: malformed JSON
            ("redirect_uris", "[\"not a url\"]"), // JsonUrls: valid JSON, not a URL
            // JsonUrls: a path entry is not an absolute URL (why migration 0021
            // strips them)
            ("redirect_uris", "[\"/\"]"),
            ("allowed_scopes", "not json"), // JsonStrings: malformed JSON
            ("allowed_grant_types", "[\"totally_unknown\"]"), // JsonAllowedGrantTypes: unknown member
            ("kind", "bogus_kind"),                           // ClientKind: unknown discriminant
        ] {
            let store = SqliteGrantStore::open_in_memory().expect("open in-memory store");
            let mut conn = store.pool().get().expect("check out a connection");
            diesel::sql_query(format!(
                "UPDATE clients SET {column} = '{bad_value}' WHERE client_id = '{SEEDED}'"
            ))
            .execute(&mut conn)
            .expect("tamper the stored row");
            drop(conn);
            assert!(
                store.read(|tx| tx.client_by_id(SEEDED)).is_err(),
                "a corrupt `{column}` must surface as a typed read error",
            );
        }
    }
}
