//! The `SqliteGrantStore` adapter — the `SQLite` implementation of the
//! [`GrantStore`] port. Holds the app-wide r2d2
//! pool of diesel `SqliteConnection`s (`wildflowerhealthio_persistence::DieselPool`)
//! onto the shared database file, applies the embedded authorization server
//! migrations once on construction (under this slice's [`MIGRATION_NAMESPACE`]),
//! and opens the port's two scopes on a checked-out connection: a read scope
//! in autocommit, a write scope in `BEGIN IMMEDIATE`. The primitives the
//! scopes hand out are implemented per concern, in the sibling `db/*` files.

use anyhow::Context;
use diesel::sqlite::SqliteConnection;
use diesel_migrations::{embed_migrations, EmbeddedMigrations};
use wildflowerhealthio_persistence::{DieselPool, PooledDieselConnection};

use crate::domain::authorization_server_error::AuthorizationServerError;
use crate::domain::GrantStore;

/// This slice's migration namespace in the shared database. Applied versions are
/// bookkept per-namespace by [`wildflowerhealthio_persistence::run_diesel_migrations`], so
/// the authorization server's `0001` and another diesel slice's `0001` never collide — the
/// stock diesel harness records versions in a single un-namespaced
/// `__diesel_schema_migrations` table, where a second diesel slice's `0001`
/// would silently mask the first.
///
/// Still `gatekeeper`: existing databases record their migrations under it.
const MIGRATION_NAMESPACE: &str = "gatekeeper";

/// The authorization server migrations, embedded from the crate's `migrations/` tree at
/// compile time (diesel layout: `<version>_<name>/up.sql` + `down.sql`).
/// Applied once per database in [`SqliteGrantStore::new`] via
/// [`wildflowerhealthio_persistence::run_diesel_migrations`] under [`MIGRATION_NAMESPACE`]
/// (see that runner for why the stock diesel harness can't be shared across
/// slices). Each migration's header says what it changes and why (see
/// `migrations/`); because each runs only once per database, an upgrade neither
/// re-drops nor re-seeds.
const MIGRATIONS: EmbeddedMigrations = embed_migrations!();

/// The `SQLite` adapter for the [`GrantStore`] port. Cheap to clone (the
/// pool is an `Arc` inside), so it drops straight into the axum state.
#[derive(Clone)]
pub struct SqliteGrantStore {
    /// The app-wide r2d2 pool onto the shared database file, built and owned
    /// by the host (`wildflowerhealthio_persistence::open_pool`): the same pool
    /// the other diesel-backed slices' stores ride. Diesel's connection API is
    /// `&mut`, so each scope checks a connection out of the pool rather than
    /// sharing one behind a mutex; the pool (an `Arc` inside) makes the store
    /// cheap to clone into the axum state. Its connections are additional
    /// openers onto the same file the host's rusqlite
    /// `persistence-rust::Connection` serves the remaining rusqlite slices
    /// from: `SQLite` permits several connections per file, and the pool's
    /// `busy_timeout` pragma rides out the brief write locks any connection
    /// takes.
    pool: DieselPool,
}

impl SqliteGrantStore {
    /// Wrap the host-owned connection `pool` and apply pending authorization server
    /// migrations once, on a single checked-out connection, under
    /// `MIGRATION_NAMESPACE`. The host builds the app-wide pool (via
    /// `wildflowerhealthio_persistence::open_pool`) on the same file its rusqlite connection
    /// opens for the other slices; both coexist (see the `pool` field).
    ///
    /// # Errors
    ///
    /// Returns an error if a connection can't be checked out of the pool or a
    /// migration fails.
    pub fn new(pool: DieselPool) -> anyhow::Result<Self> {
        let mut conn = pool
            .get()
            .context("failed to check out a connection to run authorization server migrations")?;
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MIGRATIONS,
        )
        .context("failed to apply authorization server migrations")?;
        drop(conn);
        Ok(Self { pool })
    }

    /// Build a store over a private in-memory database — for tests. Each call
    /// is an independent, freshly-migrated database. Uses
    /// `wildflowerhealthio_persistence::open_in_memory_pool`, whose shared-cache URI keeps
    /// the pooled connections on one in-memory database (a naive `:memory:`
    /// pool gives each connection its own empty db).
    ///
    /// # Errors
    ///
    /// Returns an error if the in-memory pool can't be built or migrated.
    pub fn open_in_memory() -> anyhow::Result<Self> {
        Self::new(wildflowerhealthio_persistence::open_in_memory_pool()?)
    }

    /// Check a connection out of the pool, mapping a checkout failure to the
    /// port's opaque [`AuthorizationServerError::Infrastructure`] — the shared first step
    /// of every method in the port impl below. Each query in the sibling `db/*`
    /// modules runs on one of these, checked out per call — diesel's connection
    /// API is `&mut`, so the store hands out a fresh connection rather than
    /// sharing one.
    fn connection(&self) -> Result<PooledDieselConnection, AuthorizationServerError> {
        self.pool.get().map_err(|e| {
            AuthorizationServerError::infrastructure("failed to check out a connection", e)
        })
    }

    /// The pool, for tests that tamper with stored rows via raw SQL to prove the
    /// column mappings reject an out-of-domain stored value as a typed read error
    /// (rather than a panic) at the read boundary.
    #[cfg(test)]
    pub(crate) fn pool(&self) -> &DieselPool {
        &self.pool
    }
}

/// The [`GrantTx`](crate::domain::GrantTx) a [`SqliteGrantStore`] scope
/// hands its closure: one checked-out diesel connection, in autocommit for a
/// read scope and inside `BEGIN IMMEDIATE` for a write scope. Each concern's
/// `db/` file implements its trait on it, next to that concern's `table!`.
///
/// `pub` only because it is the adapter's [`GrantStore::Tx`]; out-of-crate
/// callers can name it but reach nothing except through the traits.
pub struct SqliteGrantTx<'a> {
    /// The scope's checked-out connection, which every query in the scope runs
    /// on; inside the write scope's transaction for a write scope.
    pub(in crate::db) conn: &'a mut SqliteConnection,
}

impl GrantStore for SqliteGrantStore {
    type Tx<'a> = SqliteGrantTx<'a>;

    fn read<T, E: From<AuthorizationServerError>>(
        &self,
        f: impl FnOnce(&mut Self::Tx<'_>) -> Result<T, E>,
    ) -> Result<T, E> {
        let mut conn = self.connection()?;
        f(&mut SqliteGrantTx { conn: &mut conn })
    }

    fn write<T, E: From<AuthorizationServerError>>(
        &self,
        f: impl FnOnce(&mut Self::Tx<'_>) -> Result<T, E>,
    ) -> Result<T, E> {
        let mut conn = self.connection()?;
        let sqlite: &mut SqliteConnection = &mut conn;
        sqlite
            .immediate_transaction(|conn| {
                f(&mut SqliteGrantTx { conn }).map_err(ScopeError::Closure)
            })
            .map_err(|error| match error {
                ScopeError::Closure(error) => error,
                ScopeError::Transaction(error) => {
                    E::from(AuthorizationServerError::infrastructure(
                        "grant store transaction failed",
                        error,
                    ))
                }
            })
    }
}

/// How a write scope failed: its closure's own error, or diesel's `BEGIN`,
/// `COMMIT` or `ROLLBACK` — which diesel's transaction runner needs a
/// `From<diesel::result::Error>` for, whatever error the closure speaks.
enum ScopeError<E> {
    /// The scope's closure failed with its own error; the transaction rolls
    /// back, and the caller gets that error as it was.
    Closure(E),
    /// Diesel's `BEGIN`, `COMMIT` or `ROLLBACK` failed; the caller gets it as an
    /// infrastructure error.
    Transaction(diesel::result::Error),
}

impl<E> From<diesel::result::Error> for ScopeError<E> {
    fn from(error: diesel::result::Error) -> Self {
        ScopeError::Transaction(error)
    }
}

#[cfg(test)]
mod tests {
    use diesel::migration::{Migration, MigrationSource, MigrationVersion};
    use diesel::prelude::*;
    use diesel::sqlite::{Sqlite, SqliteConnection};

    use super::{MIGRATIONS, MIGRATION_NAMESPACE};
    use crate::db::SqliteGrantStore;
    use crate::domain::grant_store::SigningKeysTx as _;
    use crate::domain::GrantStore as _;

    /// A text column read under the alias `name`.
    #[derive(QueryableByName)]
    struct Name {
        /// The column's value.
        #[diesel(sql_type = diesel::sql_types::Text)]
        name: String,
    }

    /// A nullable column read under the alias `name`.
    #[derive(QueryableByName)]
    struct OptionalName {
        /// The column's value; `None` for NULL.
        #[diesel(sql_type = diesel::sql_types::Nullable<diesel::sql_types::Text>)]
        name: Option<String>,
    }

    /// [`MIGRATIONS`] narrowed to the versions at or below `.0` — it drives a
    /// database to the state an install was in *before* a later migration ran,
    /// so a test can observe what that migration actually changes.
    struct MigrationsThrough(&'static str);

    impl MigrationSource<Sqlite> for MigrationsThrough {
        fn migrations(&self) -> diesel::migration::Result<Vec<Box<dyn Migration<Sqlite>>>> {
            let mut migrations = MIGRATIONS.migrations()?;
            let last = MigrationVersion::from(self.0);
            migrations.retain(|m| m.name().version() <= last);
            Ok(migrations)
        }
    }

    /// The regression `0010_ohif_viewer_client_fhir_viewer_redirect` exists for:
    /// migrations are run-once, so an install that already applied `0009` never
    /// re-reads it. Editing `0009`'s `redirect_uris` in place would have left
    /// every upgraded install on the published directory URL, and `/authorize`
    /// matches `redirect_uri` by exact URL equality — so the `/fhir-viewer`
    /// launch would fail there. A fresh open applies both migrations and cannot
    /// tell the two apart; driving a database to `0009` first is the only way to
    /// observe it.
    #[test]
    fn an_install_already_at_0009_is_upgraded_onto_the_fhir_viewer_redirect() {
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0009"),
        )
        .expect("migrate to 0009");

        let seeded: Vec<Name> =
            diesel::sql_query("SELECT redirect_uris AS name FROM clients WHERE client_id = ?")
                .bind::<diesel::sql_types::Text, _>("ohif-viewer")
                .load(&mut conn)
                .expect("0009 must have seeded the ohif-viewer client");
        assert_eq!(
            seeded[0].name, r#"["/","https://wildflowerhealth.io/ohif-viewer/"]"#,
            "0009 must stay exactly as it shipped — an install that ran it sees no edit",
        );

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0010"),
        )
        .expect("upgrade through 0010");

        let upgraded: Vec<Name> =
            diesel::sql_query("SELECT redirect_uris AS name FROM clients WHERE client_id = ?")
                .bind::<diesel::sql_types::Text, _>("ohif-viewer")
                .load(&mut conn)
                .expect("the client row must survive the upgrade");
        assert_eq!(
            upgraded[0].name,
            r#"["/","https://wildflowerhealth.io/ohif-viewer/fhir-viewer"]"#,
        );
    }

    /// `0056` keeps a `software_id` to one client: on a store at `0055` that
    /// holds one twice, the first holder by `client_id` keeps it and the
    /// other loses it, and afterwards the store refuses a second holder.
    #[test]
    fn an_install_already_at_0055_keeps_each_software_id_to_one_client() {
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0055"),
        )
        .expect("migrate to 0055");
        let first_two: Vec<Name> =
            diesel::sql_query("SELECT client_id AS name FROM clients ORDER BY client_id LIMIT 2")
                .load(&mut conn)
                .expect("0055 has seeded clients");
        let [first, second] = [&first_two[0].name, &first_two[1].name];
        for client_id in [first, second] {
            diesel::sql_query("UPDATE clients SET software_id = 'entry' WHERE client_id = ?")
                .bind::<diesel::sql_types::Text, _>(client_id)
                .execute(&mut conn)
                .expect("0055 lets two clients hold one software_id");
        }

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0056"),
        )
        .expect("upgrade through 0056");

        let software_id_of = |conn: &mut SqliteConnection, client_id: &str| {
            let rows: Vec<OptionalName> =
                diesel::sql_query("SELECT software_id AS name FROM clients WHERE client_id = ?")
                    .bind::<diesel::sql_types::Text, _>(client_id)
                    .load(conn)
                    .expect("read software_id");
            rows[0].name.clone()
        };
        assert_eq!(
            [
                software_id_of(&mut conn, first),
                software_id_of(&mut conn, second)
            ],
            [Some("entry".to_owned()), None]
        );
        assert!(
            diesel::sql_query("UPDATE clients SET software_id = 'entry' WHERE client_id = ?")
                .bind::<diesel::sql_types::Text, _>(second)
                .execute(&mut conn)
                .is_err(),
            "a second holder of a software_id is refused"
        );
    }

    /// `0059` gives an existing server the App Catalog's client and makes
    /// Server Docs' launchable, keeping the Owner's disable; a server whose
    /// Owner removed Server Docs doesn't get it back.
    #[test]
    fn an_install_already_at_0058_is_given_the_app_catalog_and_keeps_its_choices() {
        use diesel::connection::SimpleConnection as _;

        use crate::db::clients::clients;
        use crate::domain::client::Client;

        const APP_CATALOG: &str = "bd9c825b55b0b3e30e798f0831c8596b";
        const SERVER_DOCS: &str = "664a01e8614050cd82ffe90350b81413";
        for (owner_did, expected) in [
            (
                format!("UPDATE clients SET disabled_at = registered_at WHERE client_id = '{SERVER_DOCS}'"),
                vec![(SERVER_DOCS, true), (APP_CATALOG, false)],
            ),
            (
                format!("DELETE FROM clients WHERE client_id = '{SERVER_DOCS}'"),
                vec![(APP_CATALOG, false)],
            ),
        ] {
            let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
            wildflowerhealthio_persistence::run_diesel_migrations(
                &mut conn,
                MIGRATION_NAMESPACE,
                MigrationsThrough("0058"),
            )
            .expect("migrate to 0058");
            conn.batch_execute(&owner_did).expect("what the Owner did");
            wildflowerhealthio_persistence::run_diesel_migrations(
                &mut conn,
                MIGRATION_NAMESPACE,
                MigrationsThrough("0059"),
            )
            .expect("upgrade through 0059");

            let launchable: Vec<Client> = clients::table
                .filter(clients::initiate_login_uri.is_not_null())
                .order(clients::client_id)
                .select(Client::as_select())
                .load(&mut conn)
                .expect("the rows read back");
            let launchable: Vec<(&str, bool)> = launchable
                .iter()
                .map(|client| (client.client_id.as_str(), client.disabled_at.is_some()))
                .collect();
            assert_eq!(launchable, expected, "{owner_did}");
        }
    }

    /// `0059` works on a server where the App Catalog already signed in, and
    /// where other clients hold the two catalog entries: the App Catalog's row
    /// gets its full registration, keeping the Owner's disable, and the others
    /// lose the entries.
    #[test]
    fn an_install_already_at_0058_that_met_the_app_catalog_is_still_upgraded() {
        use crate::db::clients::clients;
        use crate::domain::client::{Client, RefreshPolicy};

        const APP_CATALOG: &str = "bd9c825b55b0b3e30e798f0831c8596b";
        const APP_CATALOG_ENTRY: &str = "06aca74c-62ff-491a-a66f-400c23e5e945";
        const SERVER_DOCS_ENTRY: &str = "36a8d5fb-cb9e-4353-b0b8-42d98632216a";
        let migrate_through = |conn: &mut SqliteConnection, version| {
            wildflowerhealthio_persistence::run_diesel_migrations(
                conn,
                MIGRATION_NAMESPACE,
                MigrationsThrough(version),
            )
            .expect("migrate");
        };
        let holder_of = |client_id: &str, software_id: &str| Client {
            software_id: Some(software_id.to_owned()),
            ..crate::domain::test_fake::client(client_id, &["openid"])
        };
        let approved = Client {
            disabled_at: chrono::DateTime::from_timestamp(2_000, 0),
            ..crate::domain::test_fake::client(APP_CATALOG, &["openid"])
        };

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        migrate_through(&mut conn, "0058");
        for row in [
            approved.clone(),
            holder_of("first-holder", APP_CATALOG_ENTRY),
            holder_of("second-holder", SERVER_DOCS_ENTRY),
        ] {
            diesel::insert_into(clients::table)
                .values(row)
                .execute(&mut conn)
                .expect("a client at 0058");
        }
        migrate_through(&mut conn, "0059");

        let mut stored = |client_id: &str| -> Client {
            clients::table
                .find(client_id)
                .select(Client::as_select())
                .first(&mut conn)
                .expect("the row reads back")
        };
        let app_catalog = stored(APP_CATALOG);
        assert_eq!(
            app_catalog.allowed_scopes,
            ["openid", "launch", "wildflower/Client.crd"]
        );
        assert_eq!(
            app_catalog.refresh_policy,
            RefreshPolicy::trusted_on_first_use(&app_catalog.allowed_scopes)
        );
        assert_eq!(app_catalog.software_id.as_deref(), Some(APP_CATALOG_ENTRY));
        assert_eq!(
            (app_catalog.registered_at, app_catalog.disabled_at),
            (approved.registered_at, approved.disabled_at)
        );
        for holder in ["first-holder", "second-holder"] {
            assert_eq!(stored(holder).software_id, None, "{holder}");
        }
        assert_eq!(
            stored("664a01e8614050cd82ffe90350b81413")
                .software_id
                .as_deref(),
            Some(SERVER_DOCS_ENTRY)
        );
    }

    /// `0060` moves a client on an earlier data-app default, a day and a week
    /// or a week and thirty days, to ten and thirty days, and leaves every
    /// other policy as it was.
    #[test]
    fn an_install_already_at_0059_keeps_a_data_app_signed_in_for_ten_days() {
        use chrono::Duration;

        use crate::db::clients::clients;
        use crate::domain::client::{Client, RefreshPolicy};

        let policy = |idle_ttl, max_ttl, ends_with_browser_session| RefreshPolicy {
            idle_ttl,
            max_ttl,
            ends_with_browser_session,
        };
        let days = |days| Some(Duration::days(days));
        let ten_and_thirty = policy(days(10), days(30), false);
        assert_eq!(RefreshPolicy::trusted_on_first_use(&[]), ten_and_thirty);

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0059"),
        )
        .expect("migrate to 0059");
        let cases = [
            ("first-use", policy(days(1), days(7), false), ten_and_thirty),
            ("seeded", policy(days(7), days(30), false), ten_and_thirty),
            (
                "fhir-sync-pebble",
                policy(days(30), days(365), false),
                policy(days(30), days(365), false),
            ),
            (
                "owner-chosen",
                policy(days(1), days(30), false),
                policy(days(1), days(30), false),
            ),
            (
                "session-bound",
                policy(days(1), days(7), true),
                policy(days(1), days(7), true),
            ),
        ];
        for (client_id, before, _) in cases {
            diesel::insert_into(clients::table)
                .values(Client {
                    refresh_policy: before,
                    ..crate::domain::test_fake::client(client_id, &["openid"])
                })
                .execute(&mut conn)
                .expect("a client at 0059");
        }

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0060"),
        )
        .expect("upgrade through 0060");

        for (client_id, _, after) in cases {
            let stored: RefreshPolicy = clients::table
                .find(client_id)
                .select(RefreshPolicy::as_select())
                .first(&mut conn)
                .expect("the row reads back");
            assert_eq!(stored, after, "{client_id}");
        }
    }

    /// [`MIGRATIONS`] through `0009`, keeping only the one `0009` directory named
    /// `.0` — an install that opened while that was the only `0009`. Two
    /// directories share that version and the runner keys applied migrations by
    /// version alone, so such an install recorded `0009` and never runs the
    /// other one (the gap `0015` / `0016` repair).
    struct MigrationsThroughOnly0009(&'static str);

    impl MigrationSource<Sqlite> for MigrationsThroughOnly0009 {
        fn migrations(&self) -> diesel::migration::Result<Vec<Box<dyn Migration<Sqlite>>>> {
            let mut migrations = MIGRATIONS.migrations()?;
            let version_0009 = MigrationVersion::from("0009");
            migrations
                .retain(|m| m.name().version() < version_0009 || m.name().to_string() == self.0);
            // A name that matches no directory would run no `0009` at all, and
            // the full upgrade would then run both — passing the regression
            // tests with or without the repairs.
            assert_eq!(
                migrations
                    .iter()
                    .filter(|m| m.name().version() == version_0009)
                    .count(),
                1,
                "{} must name exactly one `0009` migration",
                self.0,
            );
            Ok(migrations)
        }
    }

    /// The client `client_id`'s `column`, read as text.
    fn column_for_client(conn: &mut SqliteConnection, column: &str, client_id: &str) -> Vec<Name> {
        diesel::sql_query(format!(
            "SELECT {column} AS name FROM clients WHERE client_id = ?"
        ))
        .bind::<diesel::sql_types::Text, _>(client_id)
        .load(conn)
        .expect("query clients")
    }

    /// What a seed migration's test reads of a client row: its name, kind,
    /// secret hash and refresh policy. Named columns rather than a whole
    /// `Client`, so a column a later migration adds doesn't break a read at an
    /// earlier one.
    type SeededClientColumns = (
        String,
        crate::domain::client::ClientKind,
        Option<String>,
        crate::domain::client::RefreshPolicy,
    );

    /// The [`SeededClientColumns`] of `client_id`'s row, if it has one.
    fn seeded_client_columns(
        conn: &mut SqliteConnection,
        client_id: &str,
    ) -> Option<SeededClientColumns> {
        use crate::db::clients::clients;
        use crate::domain::client::RefreshPolicy;

        clients::table
            .find(client_id)
            .select((
                clients::name,
                clients::kind,
                clients::secret_hash,
                RefreshPolicy::as_select(),
            ))
            .first(conn)
            .optional()
            .expect("query clients")
    }

    /// The regression `0015_repair_importer_client_write_scopes` exists for: an
    /// install that ran only `0009_seed_ohif_viewer_client` (it landed first)
    /// skipped `0009_widen_importer_client_write_scopes`, and kept the `0008`
    /// scope set. Upgrading it must widen the Importer's scopes to `0009`'s set.
    #[test]
    fn an_install_that_ran_only_the_ohif_0009_gains_the_importer_write_scopes() {
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThroughOnly0009("0009_seed_ohif_viewer_client"),
        )
        .expect("migrate to the OHIF 0009 alone");
        assert_eq!(
            column_for_client(&mut conn, "allowed_scopes", "importer-app")[0].name,
            r#"["launch","openid","fhirUser","system/DocumentReference.rs","system/DocumentReference.u","system/Patient.u","system/Observation.u"]"#,
            "the importer widening was skipped, leaving 0008's set",
        );

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0015"),
        )
        .expect("upgrade through 0015");

        assert_eq!(
            column_for_client(&mut conn, "allowed_scopes", "importer-app")[0].name,
            r#"["launch","openid","fhirUser","system/DocumentReference.cruds","system/Patient.cruds","system/Observation.cruds","system/Practitioner.cruds","system/DiagnosticReport.cruds","system/Medication.cruds","system/MedicationRequest.cruds","system/MedicationDispense.cruds","system/ServiceRequest.cruds","system/ImagingStudy.cruds"]"#,
        );
    }

    /// The regression `0016_repair_ohif_viewer_client` exists for: an install
    /// that ran only `0009_widen_importer_client_write_scopes` has no
    /// `ohif-viewer` client, so `0010`'s redirect update matched nothing.
    /// Upgrading it must seed the client in the `0009` + `0010` end state.
    #[test]
    fn an_install_that_ran_only_the_importer_0009_gains_the_ohif_viewer_client() {
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThroughOnly0009("0009_widen_importer_client_write_scopes"),
        )
        .expect("migrate to the importer 0009 alone");
        assert!(
            column_for_client(&mut conn, "client_id", "ohif-viewer").is_empty(),
            "the OHIF seed was skipped",
        );

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0016"),
        )
        .expect("upgrade through 0016");

        assert_eq!(
            column_for_client(&mut conn, "redirect_uris", "ohif-viewer")[0].name,
            r#"["/","https://wildflowerhealth.io/ohif-viewer/fhir-viewer"]"#,
        );
        assert_eq!(
            column_for_client(&mut conn, "allowed_scopes", "ohif-viewer")[0].name,
            r#"["launch","openid","fhirUser","system/Patient.rs","system/ImagingStudy.rs","system/DocumentReference.rs"]"#,
        );
    }

    /// The repairs leave a row alone once it has changed from the state they
    /// fix: an Importer client whose scopes were changed after `0009` is not
    /// reset to `0009`'s set, and an existing `ohif-viewer` row is not
    /// touched.
    #[test]
    fn the_0009_repairs_leave_changed_rows_alone() {
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0013"),
        )
        .expect("migrate to 0013");
        diesel::sql_query(
            "UPDATE clients SET allowed_scopes = '[\"launch\"]' \
             WHERE client_id IN ('importer-app', 'ohif-viewer')",
        )
        .execute(&mut conn)
        .expect("change both rows");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0016"),
        )
        .expect("upgrade through the repairs");

        for client_id in ["importer-app", "ohif-viewer"] {
            assert_eq!(
                column_for_client(&mut conn, "allowed_scopes", client_id)[0].name,
                r#"["launch"]"#,
                "{client_id} must be left as it was",
            );
        }
    }

    /// Every migration has a version of its own, apart from the historical
    /// `0009` pair (left as it shipped; `0015` / `0016` repair it). The runner
    /// records applied migrations by version alone, so a second directory
    /// under a version an install has already applied is silently skipped
    /// there — while a fresh database runs it, so no other test notices.
    #[test]
    fn migration_versions_are_unique_apart_from_the_historical_0009_pair() {
        let mut names_by_version = std::collections::BTreeMap::<String, Vec<String>>::new();
        for migration in
            MigrationSource::<Sqlite>::migrations(&MIGRATIONS).expect("load migrations")
        {
            names_by_version
                .entry(migration.name().version().to_string())
                .or_default()
                .push(migration.name().to_string());
        }
        let mut shared: Vec<(String, Vec<String>)> = names_by_version
            .into_iter()
            .filter(|(_, names)| names.len() > 1)
            .collect();
        for (_, names) in &mut shared {
            names.sort();
        }
        assert_eq!(
            shared,
            vec![(
                "0009".to_owned(),
                vec![
                    "0009_seed_ohif_viewer_client".to_owned(),
                    "0009_widen_importer_client_write_scopes".to_owned(),
                ],
            )],
            "give each new migration a version no other migration uses",
        );
    }

    /// A new seed reaches an install that already ran every earlier migration:
    /// driving a database through `0018` and then opening it with the full set
    /// must add the `lifting-app` client (`0019`) with its exact redirect URIs
    /// and scope set — the upgrade path a fresh open cannot distinguish from a
    /// first run.
    #[test]
    fn an_install_already_at_0018_gains_the_lifting_app_client() {
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0018"),
        )
        .expect("migrate to 0018");

        let before: Vec<Name> =
            diesel::sql_query("SELECT client_id AS name FROM clients WHERE client_id = ?")
                .bind::<diesel::sql_types::Text, _>("lifting-app")
                .load(&mut conn)
                .expect("query clients");
        assert!(
            before.is_empty(),
            "no migration through 0018 seeds lifting-app"
        );

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0019"),
        )
        .expect("upgrade through 0019");

        let redirects: Vec<Name> =
            diesel::sql_query("SELECT redirect_uris AS name FROM clients WHERE client_id = ?")
                .bind::<diesel::sql_types::Text, _>("lifting-app")
                .load(&mut conn)
                .expect("0019 must seed the lifting-app client");
        assert_eq!(
            redirects[0].name,
            r#"["/","https://wildflowerhealth.io/lifting-app/"]"#,
        );
        let scopes: Vec<Name> =
            diesel::sql_query("SELECT allowed_scopes AS name FROM clients WHERE client_id = ?")
                .bind::<diesel::sql_types::Text, _>("lifting-app")
                .load(&mut conn)
                .expect("query scopes");
        assert_eq!(
            scopes[0].name,
            r#"["launch","launch/patient","openid","fhirUser","system/Patient.rs","system/PlanDefinition.crus","system/ServiceRequest.crus","system/Procedure.crus","system/Observation.crus"]"#,
        );
    }

    /// The scopes a client allows, as its stored JSON array.
    fn allowed_scopes_of(conn: &mut SqliteConnection, client_id: &str) -> String {
        let scopes: Vec<Name> =
            diesel::sql_query("SELECT allowed_scopes AS name FROM clients WHERE client_id = ?")
                .bind::<diesel::sql_types::Text, _>(client_id)
                .load(conn)
                .expect("query scopes");
        scopes
            .into_iter()
            .next()
            .unwrap_or_else(|| panic!("{client_id} is seeded"))
            .name
    }

    /// An install already at `0019` — Medications and Lifting allowing
    /// `launch/patient` — is moved by `0020` onto the in-app patient pick: both
    /// clients lose `launch/patient`, and Medications gains `system/Patient.rs`
    /// for its picker. Reverting `0020` restores what `0019` left.
    #[test]
    fn an_install_already_at_0019_drops_launch_patient_from_the_app_clients() {
        const MEDICATIONS_AT_0019: &str = r#"["launch","launch/patient","openid","fhirUser","system/MedicationRequest.rs","system/Medication.rs"]"#;
        const LIFTING_AT_0019: &str = r#"["launch","launch/patient","openid","fhirUser","system/Patient.rs","system/PlanDefinition.crus","system/ServiceRequest.crus","system/Procedure.crus","system/Observation.crus"]"#;

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0019"),
        )
        .expect("migrate to 0019");
        assert_eq!(
            allowed_scopes_of(&mut conn, "medications-app"),
            MEDICATIONS_AT_0019
        );
        assert_eq!(allowed_scopes_of(&mut conn, "lifting-app"), LIFTING_AT_0019);

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0020"),
        )
        .expect("upgrade through 0020");
        assert_eq!(
            allowed_scopes_of(&mut conn, "medications-app"),
            r#"["launch","openid","fhirUser","system/MedicationRequest.rs","system/Medication.rs","system/Patient.rs"]"#,
        );
        assert_eq!(
            allowed_scopes_of(&mut conn, "lifting-app"),
            r#"["launch","openid","fhirUser","system/Patient.rs","system/PlanDefinition.crus","system/ServiceRequest.crus","system/Procedure.crus","system/Observation.crus"]"#,
        );

        let migration_0020 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0020"))
            .expect("0020 is embedded");
        migration_0020.revert(&mut conn).expect("revert 0020");
        assert_eq!(
            allowed_scopes_of(&mut conn, "medications-app"),
            MEDICATIONS_AT_0019
        );
        assert_eq!(allowed_scopes_of(&mut conn, "lifting-app"), LIFTING_AT_0019);
    }

    /// An install already at `0020` — each seeded first-party client holding a
    /// `"/"` path entry ahead of its absolute redirect — is moved by `0021` onto
    /// absolute entries only: every path entry is gone, the absolute ones keep
    /// their order, a row with no path entry is left untouched, and every row
    /// decodes as a [`Client`](crate::domain::client::Client).
    #[test]
    fn an_install_already_at_0020_drops_path_entries_from_redirect_uris() {
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0020"),
        )
        .expect("migrate to 0020");
        let redirect_uris_of = |conn: &mut SqliteConnection, client_id: &str| {
            column_for_client(conn, "redirect_uris", client_id)[0]
                .name
                .clone()
        };
        for (client_id, at_0020) in [
            (
                "medications-app",
                r#"["/","https://wildflowerhealth.io/medications-app/"]"#,
            ),
            (
                "web-trace-app",
                r#"["/","https://wildflowerhealth.io/web-trace-app/"]"#,
            ),
            (
                "importer-app",
                r#"["/","https://wildflowerhealth.io/importer-app/"]"#,
            ),
            (
                "ohif-viewer",
                r#"["/","https://wildflowerhealth.io/ohif-viewer/fhir-viewer"]"#,
            ),
            (
                "lifting-app",
                r#"["/","https://wildflowerhealth.io/lifting-app/"]"#,
            ),
        ] {
            assert_eq!(redirect_uris_of(&mut conn, client_id), at_0020);
        }
        // A path entry between two absolute ones, so the rebuilt array must
        // keep the absolute entries in their original order.
        diesel::sql_query(
            "UPDATE clients SET redirect_uris = \
             '[\"https://b.example/cb\",\"/nested/\",\"https://a.example/cb\"]' \
             WHERE client_id = 'web-trace-app'",
        )
        .execute(&mut conn)
        .expect("plant an interleaved path entry");
        let docs_at_0020 = redirect_uris_of(&mut conn, "wildflower-server-docs");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0021"),
        )
        .expect("upgrade through 0021");

        for (client_id, after) in [
            (
                "medications-app",
                r#"["https://wildflowerhealth.io/medications-app/"]"#,
            ),
            (
                "web-trace-app",
                r#"["https://b.example/cb","https://a.example/cb"]"#,
            ),
            (
                "importer-app",
                r#"["https://wildflowerhealth.io/importer-app/"]"#,
            ),
            (
                "ohif-viewer",
                r#"["https://wildflowerhealth.io/ohif-viewer/fhir-viewer"]"#,
            ),
            (
                "lifting-app",
                r#"["https://wildflowerhealth.io/lifting-app/"]"#,
            ),
        ] {
            assert_eq!(redirect_uris_of(&mut conn, client_id), after);
        }
        assert_eq!(
            redirect_uris_of(&mut conn, "wildflower-server-docs"),
            docs_at_0020,
            "a row with no path entry is left untouched",
        );
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MIGRATIONS,
        )
        .expect("upgrade through the rest");
        let clients: Vec<crate::domain::client::Client> = crate::db::clients::clients::table
            .select(crate::domain::client::Client::as_select())
            .load(&mut conn)
            .expect("every migrated row decodes as a Client");
        assert!(!clients.is_empty());
    }

    /// A new seed reaches an install that already ran every earlier migration:
    /// driving a database through `0021` and then opening it with the full set
    /// must add the `health-viewer-app` client (`0022`) with its exact redirect
    /// URIs and scope set.
    #[test]
    fn an_install_already_at_0021_gains_the_health_viewer_app_client() {
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0021"),
        )
        .expect("migrate to 0021");
        assert!(
            column_for_client(&mut conn, "client_id", "health-viewer-app").is_empty(),
            "no migration through 0021 seeds health-viewer-app"
        );

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0022"),
        )
        .expect("upgrade through 0022");

        assert_eq!(
            column_for_client(&mut conn, "redirect_uris", "health-viewer-app")[0].name,
            r#"["https://wildflowerhealth.io/health-viewer-app/"]"#,
        );
        assert_eq!(
            allowed_scopes_of(&mut conn, "health-viewer-app"),
            r#"["launch","openid","fhirUser","system/Observation.rs","system/MedicationRequest.rs","system/Patient.rs"]"#,
        );
    }

    /// An install already at `0023`, holding a launch context, is moved by
    /// `0024` onto a nullable `client_id`: the row survives intact, a launch for
    /// any client (NULL client) can then be stored, and the table refuses a
    /// patient on a launch with no client.
    #[test]
    fn an_install_already_at_0023_keeps_its_launches_and_admits_any_client() {
        use diesel::connection::SimpleConnection as _;

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0023"),
        )
        .expect("migrate to 0023");
        conn.batch_execute(
            "INSERT INTO launch_contexts (nonce, client_id, patient, created_at, expires_at) \
             VALUES ('bound', 'app', 'pat-1', '2026-01-01T00:00:00Z', '2026-01-01T00:05:00Z')",
        )
        .expect("a launch at 0023");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MIGRATIONS,
        )
        .expect("upgrade through 0024");

        let kept: Vec<Name> = diesel::sql_query(
            "SELECT client_id || ':' || patient AS name FROM launch_contexts WHERE nonce = 'bound'",
        )
        .load(&mut conn)
        .expect("read the kept launch");
        assert_eq!(kept.len(), 1);
        assert_eq!(kept[0].name, "app:pat-1");
        conn.batch_execute(
            "INSERT INTO launch_contexts (nonce, client_id, patient, created_at, expires_at) \
             VALUES ('any', NULL, NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:05:00Z')",
        )
        .expect("a launch for any client is stored");
        assert!(
            conn.batch_execute(
                "INSERT INTO launch_contexts (nonce, client_id, patient, created_at, expires_at) \
                 VALUES ('bad', NULL, 'pat-1', '2026-01-01T00:00:00Z', '2026-01-01T00:05:00Z')",
            )
            .is_err(),
            "a patient needs a client"
        );
    }

    /// An install already at `0024` re-keys Lifting's clients when `0025` runs:
    /// the production client and a debug build's dev client take their random
    /// ids, the production redirect moves to `/lifting/`, what was issued to
    /// them (here a launch) follows, and reverting `0025` restores `0019`'s ids.
    #[test]
    fn an_install_already_at_0024_rekeys_the_lifting_clients() {
        use diesel::connection::SimpleConnection as _;
        const STRENGTH: &str = "bdf9fc5cb5a28c6683b49896b0ef8a75";
        const STRENGTH_DEV: &str = "8467e680a05f1e92e22864e923144e5a";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0024"),
        )
        .expect("migrate to 0024");
        conn.batch_execute(
            "INSERT INTO clients \
             (client_id, name, kind, redirect_uris, allowed_scopes, allowed_grant_types, \
              secret_hash, registered_at, disabled_at) \
             VALUES ('lifting-app-dev', 'Lifting (Dev)', 'public', \
                     '[\"http://localhost:5199/\"]', '[\"launch\"]', \
                     '[\"authorization_code\"]', NULL, '2024-01-01 00:00:00+00:00', NULL); \
             INSERT INTO launch_contexts (nonce, client_id, patient, created_at, expires_at) \
             VALUES ('issued', 'lifting-app', 'pat-1', \
                     '2026-01-01T00:00:00Z', '2026-01-01T00:05:00Z')",
        )
        .expect("a dev client and a launch at 0024");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0025"),
        )
        .expect("upgrade through 0025");

        assert!(column_for_client(&mut conn, "client_id", "lifting-app").is_empty());
        assert!(column_for_client(&mut conn, "client_id", "lifting-app-dev").is_empty());
        assert_eq!(
            column_for_client(&mut conn, "redirect_uris", STRENGTH)[0].name,
            r#"["https://wildflowerhealth.io/lifting/"]"#,
        );
        assert_eq!(
            column_for_client(&mut conn, "redirect_uris", STRENGTH_DEV)[0].name,
            r#"["http://localhost:5199/"]"#,
        );
        let launch: Vec<Name> = diesel::sql_query(
            "SELECT client_id AS name FROM launch_contexts WHERE nonce = 'issued'",
        )
        .load(&mut conn)
        .expect("read the launch");
        assert_eq!(launch[0].name, STRENGTH);

        let migration_0025 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0025"))
            .expect("0025 is embedded");
        migration_0025.revert(&mut conn).expect("revert 0025");
        assert_eq!(
            column_for_client(&mut conn, "redirect_uris", "lifting-app")[0].name,
            r#"["https://wildflowerhealth.io/lifting-app/"]"#,
        );
        assert_eq!(
            column_for_client(&mut conn, "client_id", "lifting-app-dev").len(),
            1
        );
    }

    /// An install already at `0027` re-keys the site's clients when `0028` runs:
    /// each production client takes its random id and its redirect moves to the
    /// product's path, each dev client takes its random id, what was issued to
    /// them (here a launch) follows, and the Synthetic Data Loader gains a
    /// production client. Reverting `0028` restores the old ids and paths and
    /// removes that client.
    #[test]
    fn an_install_already_at_0027_rekeys_the_site_app_clients() {
        use diesel::connection::SimpleConnection as _;
        const SYNTHETIC_DATA: &str = "225ba6af034a3acec6be7ff8010df67f";
        // (old id, new id, the redirect it holds after `0028`).
        let production = [
            (
                "medications-app",
                "9769f8b274370708d0d3ebb2e3e59b7c",
                r#"["https://wildflowerhealth.io/medications/"]"#,
            ),
            (
                "importer-app",
                "165cd26573e5ac72378e6ad2d2198330",
                r#"["https://wildflowerhealth.io/importer/"]"#,
            ),
            (
                "health-viewer-app",
                "474e103de61f9141c4b640d59bfa130e",
                r#"["https://wildflowerhealth.io/health-viewer/"]"#,
            ),
            (
                "wildflower-server-docs",
                "664a01e8614050cd82ffe90350b81413",
                r#"["https://wildflowerhealth.io/server-docs/"]"#,
            ),
        ];
        let dev = [
            ("medications-app-dev", "4be2ee91360733fdcb99b43a3822de5f"),
            ("importer-app-dev", "57268ff88aea38d6a22de56ae53e2c28"),
            ("health-viewer-app-dev", "e7efc7c805f5f8f640bb3b3d48a2d7aa"),
            ("synthetic-data-app-dev", "07a31e58db3367afda5c6480e03ed993"),
        ];

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0027"),
        )
        .expect("migrate to 0027");
        let redirects_at_0027: Vec<String> = production
            .iter()
            .map(|(old, _, _)| {
                column_for_client(&mut conn, "redirect_uris", old)[0]
                    .name
                    .clone()
            })
            .collect();
        for (old, _) in dev {
            conn.batch_execute(&format!(
                "INSERT INTO clients \
                 (client_id, name, kind, redirect_uris, allowed_scopes, allowed_grant_types, \
                  secret_hash, registered_at, disabled_at) \
                 VALUES ('{old}', 'A (Dev)', 'public', '[\"http://localhost:5190/\"]', \
                         '[\"launch\"]', '[\"authorization_code\"]', NULL, \
                         '2024-01-01 00:00:00+00:00', NULL)"
            ))
            .expect("a dev client at 0027");
        }
        conn.batch_execute(
            "INSERT INTO launch_contexts (nonce, client_id, patient, created_at, expires_at) \
             VALUES ('issued', 'importer-app', 'pat-1', \
                     '2026-01-01T00:00:00Z', '2026-01-01T00:05:00Z')",
        )
        .expect("a launch at 0027");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0028"),
        )
        .expect("upgrade through 0028");

        for (old, new, redirects) in production {
            assert!(column_for_client(&mut conn, "client_id", old).is_empty());
            assert_eq!(
                column_for_client(&mut conn, "redirect_uris", new)[0].name,
                redirects,
            );
        }
        for (old, new) in dev {
            assert!(column_for_client(&mut conn, "client_id", old).is_empty());
            assert_eq!(
                column_for_client(&mut conn, "redirect_uris", new)[0].name,
                r#"["http://localhost:5190/"]"#,
            );
        }
        let launch: Vec<Name> = diesel::sql_query(
            "SELECT client_id AS name FROM launch_contexts WHERE nonce = 'issued'",
        )
        .load(&mut conn)
        .expect("read the launch");
        assert_eq!(launch[0].name, "165cd26573e5ac72378e6ad2d2198330");
        assert_eq!(
            column_for_client(&mut conn, "redirect_uris", SYNTHETIC_DATA)[0].name,
            r#"["https://wildflowerhealth.io/synthetic-data/"]"#,
        );

        let migration_0028 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0028"))
            .expect("0028 is embedded");
        migration_0028.revert(&mut conn).expect("revert 0028");
        for ((old, _, _), at_0027) in production.iter().zip(&redirects_at_0027) {
            assert_eq!(
                &column_for_client(&mut conn, "redirect_uris", old)[0].name,
                at_0027,
            );
        }
        for (old, _) in dev {
            assert_eq!(column_for_client(&mut conn, "client_id", old).len(), 1);
        }
        assert!(column_for_client(&mut conn, "client_id", SYNTHETIC_DATA).is_empty());
    }

    /// An install already at `0028` re-keys the OHIF viewer's clients when
    /// `0029` runs: the production client and a debug build's dev client take
    /// their random ids and keep their redirects, and what was issued to them
    /// (here a launch) follows. Reverting `0029` restores the old ids.
    #[test]
    fn an_install_already_at_0028_rekeys_the_ohif_viewer_clients() {
        use diesel::connection::SimpleConnection as _;
        const OHIF_VIEWER: &str = "941de68e6b59eb9dcc32df8ede89e636";
        const OHIF_VIEWER_DEV: &str = "f9866f7b1d0d8505dc65ef4f749664b5";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0028"),
        )
        .expect("migrate to 0028");
        conn.batch_execute(
            "INSERT INTO clients \
             (client_id, name, kind, redirect_uris, allowed_scopes, allowed_grant_types, \
              secret_hash, registered_at, disabled_at) \
             VALUES ('ohif-viewer-dev', 'Imaging (Dev)', 'public', \
                     '[\"http://localhost:5194/fhir-viewer\"]', '[\"launch\"]', \
                     '[\"authorization_code\"]', NULL, '2024-01-01 00:00:00+00:00', NULL); \
             INSERT INTO launch_contexts (nonce, client_id, patient, created_at, expires_at) \
             VALUES ('issued', 'ohif-viewer', 'pat-1', \
                     '2026-01-01T00:00:00Z', '2026-01-01T00:05:00Z')",
        )
        .expect("a dev client and a launch at 0028");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0029"),
        )
        .expect("upgrade through 0029");

        assert!(column_for_client(&mut conn, "client_id", "ohif-viewer").is_empty());
        assert!(column_for_client(&mut conn, "client_id", "ohif-viewer-dev").is_empty());
        assert_eq!(
            column_for_client(&mut conn, "redirect_uris", OHIF_VIEWER)[0].name,
            r#"["https://wildflowerhealth.io/ohif-viewer/fhir-viewer"]"#,
        );
        assert_eq!(
            column_for_client(&mut conn, "redirect_uris", OHIF_VIEWER_DEV)[0].name,
            r#"["http://localhost:5194/fhir-viewer"]"#,
        );
        let launch: Vec<Name> = diesel::sql_query(
            "SELECT client_id AS name FROM launch_contexts WHERE nonce = 'issued'",
        )
        .load(&mut conn)
        .expect("read the launch");
        assert_eq!(launch[0].name, OHIF_VIEWER);

        let migration_0029 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0029"))
            .expect("0029 is embedded");
        migration_0029.revert(&mut conn).expect("revert 0029");
        for client_id in ["ohif-viewer", "ohif-viewer-dev"] {
            assert_eq!(
                column_for_client(&mut conn, "client_id", client_id).len(),
                1
            );
        }
        assert!(column_for_client(&mut conn, "client_id", OHIF_VIEWER).is_empty());
    }

    /// An install already at `0029` re-keys FHIR Sync for Pebble's clients when
    /// `0030` runs: the production client and a debug build's dev client take
    /// their random ids and keep their redirects, and what was issued to them
    /// (here a launch) follows. Reverting `0030` restores the old ids.
    #[test]
    fn an_install_already_at_0029_rekeys_the_fhir_sync_pebble_clients() {
        use diesel::connection::SimpleConnection as _;
        const FHIR_SYNC_PEBBLE: &str = "6847df97d54c31936d54ca1b36b3bb09";
        const FHIR_SYNC_PEBBLE_DEV: &str = "61e195d6b08bab6bf2cedb1ef3831fa7";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0029"),
        )
        .expect("migrate to 0029");
        conn.batch_execute(
            "INSERT INTO clients \
             (client_id, name, kind, redirect_uris, allowed_scopes, allowed_grant_types, \
              secret_hash, registered_at, disabled_at) \
             VALUES ('fhir-sync-pebble-dev', 'FHIR Sync for Pebble (Dev)', 'public', \
                     '[\"http://localhost:5195/\"]', '[\"openid\"]', \
                     '[\"authorization_code\"]', NULL, '2024-01-01 00:00:00+00:00', NULL); \
             INSERT INTO launch_contexts (nonce, client_id, patient, created_at, expires_at) \
             VALUES ('issued', 'fhir-sync-pebble', 'pat-1', \
                     '2026-01-01T00:00:00Z', '2026-01-01T00:05:00Z')",
        )
        .expect("a dev client and a launch at 0029");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0030"),
        )
        .expect("upgrade through 0030");

        assert!(column_for_client(&mut conn, "client_id", "fhir-sync-pebble").is_empty());
        assert!(column_for_client(&mut conn, "client_id", "fhir-sync-pebble-dev").is_empty());
        assert_eq!(
            column_for_client(&mut conn, "redirect_uris", FHIR_SYNC_PEBBLE)[0].name,
            r#"["https://wildflowerhealth.io/fhir-sync-pebble/"]"#,
        );
        assert_eq!(
            column_for_client(&mut conn, "redirect_uris", FHIR_SYNC_PEBBLE_DEV)[0].name,
            r#"["http://localhost:5195/"]"#,
        );
        let launch: Vec<Name> = diesel::sql_query(
            "SELECT client_id AS name FROM launch_contexts WHERE nonce = 'issued'",
        )
        .load(&mut conn)
        .expect("read the launch");
        assert_eq!(launch[0].name, FHIR_SYNC_PEBBLE);

        let migration_0030 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0030"))
            .expect("0030 is embedded");
        migration_0030.revert(&mut conn).expect("revert 0030");
        for client_id in ["fhir-sync-pebble", "fhir-sync-pebble-dev"] {
            assert_eq!(
                column_for_client(&mut conn, "client_id", client_id).len(),
                1
            );
        }
        assert!(column_for_client(&mut conn, "client_id", FHIR_SYNC_PEBBLE).is_empty());
    }

    /// An install already at `0031` — the launcher's client allowing `0012`'s
    /// maximal vocabulary — is narrowed by `0032` to the scopes the launcher
    /// asks for. Reverting `0032` restores what `0031` left.
    #[test]
    fn an_install_already_at_0031_narrows_the_launcher_client() {
        const LAUNCHER: &str = "03a513940b52f8c2649a5366d1a26d19";
        const LAUNCHER_AT_0031: &str = r#"["openid","profile","fhirUser","launch","launch/patient","offline_access","wildflower/launch","system/*.cruds","wildflower/*.cruds"]"#;

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0031"),
        )
        .expect("migrate to 0031");
        assert_eq!(allowed_scopes_of(&mut conn, LAUNCHER), LAUNCHER_AT_0031);

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0032"),
        )
        .expect("upgrade through 0032");
        assert_eq!(
            allowed_scopes_of(&mut conn, LAUNCHER),
            r#"["launch","launch/patient","wildflower/launch","system/*.cruds","wildflower/*.cruds"]"#,
        );

        let migration_0032 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0032"))
            .expect("0032 is embedded");
        migration_0032.revert(&mut conn).expect("revert 0032");
        assert_eq!(allowed_scopes_of(&mut conn, LAUNCHER), LAUNCHER_AT_0031);
    }

    /// An install already at `0031`, holding the host app's client under its
    /// old `wildflower-host` id and a grant of it, re-keys both when `0033`
    /// runs: no `wildflower-host` row lingers beside the one seeding upserts.
    /// Reverting `0033` restores the old id.
    #[test]
    fn an_install_already_at_0031_rekeys_the_host_app_client() {
        use diesel::connection::SimpleConnection as _;
        const HOST_APP: &str = "c4e755b6a4c1abf2aae6d0d83f2545a5";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0031"),
        )
        .expect("migrate to 0031");
        conn.batch_execute(
            "INSERT INTO clients \
             (client_id, name, kind, redirect_uris, allowed_scopes, allowed_grant_types, \
              secret_hash, registered_at, disabled_at) \
             VALUES ('wildflower-host', 'Wildflower (host)', 'public', '[]', \
                     '[\"system/*.cruds\"]', '[\"device_code\"]', NULL, \
                     '2024-01-01 00:00:00+00:00', NULL); \
             INSERT INTO device_grants \
             (id, client_id, scopes, granted_at, last_used_at, patient, device_name) \
             VALUES ('host-grant', 'wildflower-host', '[\"system/*.cruds\"]', \
                     '2026-01-01T00:00:00Z', NULL, NULL, 'The Owner''s laptop')",
        )
        .expect("the host app's client and a grant at 0031");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0033"),
        )
        .expect("upgrade through 0033");

        assert!(column_for_client(&mut conn, "client_id", "wildflower-host").is_empty());
        assert_eq!(
            column_for_client(&mut conn, "name", HOST_APP)[0].name,
            "Wildflower Host"
        );
        let grant: Vec<Name> = diesel::sql_query(
            "SELECT client_id AS name FROM device_grants WHERE id = 'host-grant'",
        )
        .load(&mut conn)
        .expect("read the grant");
        assert_eq!(grant[0].name, HOST_APP);

        let migration_0033 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0033"))
            .expect("0033 is embedded");
        migration_0033.revert(&mut conn).expect("revert 0033");
        assert_eq!(
            column_for_client(&mut conn, "client_id", "wildflower-host").len(),
            1
        );
        assert!(column_for_client(&mut conn, "client_id", HOST_APP).is_empty());
    }

    /// An install already at `0034` renames the Plots and Strength clients
    /// when `0035` runs: each client still holding its seeded name takes its
    /// product's, and one whose name is anything else keeps it. Reverting
    /// `0035` restores the seeded names.
    #[test]
    fn an_install_already_at_0034_renames_the_plots_and_strength_clients() {
        use diesel::connection::SimpleConnection as _;
        const PLOTS: &str = "474e103de61f9141c4b640d59bfa130e";
        const PLOTS_DEV: &str = "e7efc7c805f5f8f640bb3b3d48a2d7aa";
        const STRENGTH: &str = "bdf9fc5cb5a28c6683b49896b0ef8a75";
        const STRENGTH_DEV: &str = "8467e680a05f1e92e22864e923144e5a";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0034"),
        )
        .expect("migrate to 0034");
        conn.batch_execute(
            "INSERT INTO clients \
             (client_id, name, kind, redirect_uris, allowed_scopes, allowed_grant_types, \
              secret_hash, registered_at, disabled_at) \
             VALUES ('e7efc7c805f5f8f640bb3b3d48a2d7aa', 'Health Viewer (Dev)', 'public', \
                     '[\"http://localhost:5196/\"]', '[\"launch\"]', \
                     '[\"authorization_code\"]', NULL, '2024-01-01 00:00:00+00:00', NULL), \
                    ('8467e680a05f1e92e22864e923144e5a', 'My lifts', 'public', \
                     '[\"http://localhost:5199/\"]', '[\"launch\"]', \
                     '[\"authorization_code\"]', NULL, '2024-01-01 00:00:00+00:00', NULL)",
        )
        .expect("the dev clients at 0034, Strength's under another name");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0035"),
        )
        .expect("upgrade through 0035");

        let name_of = |conn: &mut SqliteConnection, client_id: &str| {
            column_for_client(conn, "name", client_id)[0].name.clone()
        };
        assert_eq!(name_of(&mut conn, PLOTS), "Plots");
        assert_eq!(name_of(&mut conn, PLOTS_DEV), "Plots (Dev)");
        assert_eq!(name_of(&mut conn, STRENGTH), "Strength");
        assert_eq!(name_of(&mut conn, STRENGTH_DEV), "My lifts");

        let migration_0035 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0035"))
            .expect("0035 is embedded");
        migration_0035.revert(&mut conn).expect("revert 0035");
        assert_eq!(name_of(&mut conn, PLOTS), "Synthesized Health Viewer");
        assert_eq!(name_of(&mut conn, PLOTS_DEV), "Health Viewer (Dev)");
        assert_eq!(name_of(&mut conn, STRENGTH), "Lifting");
        assert_eq!(name_of(&mut conn, STRENGTH_DEV), "My lifts");
    }

    /// An install already at `0036` gains each hosted app's own origin as a
    /// redirect when `0037` runs, in front of the redirect on
    /// `wildflowerhealth.io` it held; a client whose list the Owner changed
    /// keeps it. Reverting `0037` restores the lists.
    #[test]
    fn an_install_already_at_0036_adds_the_app_origin_redirects() {
        use diesel::connection::SimpleConnection as _;
        const MEDICATIONS: &str = "9769f8b274370708d0d3ebb2e3e59b7c";
        const OHIF_VIEWER: &str = "941de68e6b59eb9dcc32df8ede89e636";
        const LAUNCHER: &str = "03a513940b52f8c2649a5366d1a26d19";
        const STRENGTH: &str = "bdf9fc5cb5a28c6683b49896b0ef8a75";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0036"),
        )
        .expect("migrate to 0036");
        conn.batch_execute(&format!(
            "UPDATE clients SET redirect_uris = '[\"https://lifts.example/\"]' \
             WHERE client_id = '{STRENGTH}'"
        ))
        .expect("Strength's redirects changed by the Owner at 0036");
        let redirects_of = |conn: &mut SqliteConnection, client_id: &str| {
            column_for_client(conn, "redirect_uris", client_id)[0]
                .name
                .clone()
        };
        let at_0036 = [MEDICATIONS, OHIF_VIEWER, LAUNCHER, STRENGTH]
            .map(|client_id| redirects_of(&mut conn, client_id));

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0037"),
        )
        .expect("upgrade through 0037");

        assert_eq!(
            redirects_of(&mut conn, MEDICATIONS),
            r#"["https://medications.wildflowerhealth.io/","https://wildflowerhealth.io/medications/"]"#,
        );
        assert_eq!(
            redirects_of(&mut conn, OHIF_VIEWER),
            r#"["https://ohif-viewer.wildflowerhealth.io/fhir-viewer","https://wildflowerhealth.io/ohif-viewer/fhir-viewer"]"#,
        );
        assert_eq!(
            redirects_of(&mut conn, LAUNCHER),
            r#"["https://launcher.wildflowerhealth.io/","https://wildflowerhealth.io/launcher/"]"#,
        );
        assert_eq!(
            redirects_of(&mut conn, STRENGTH),
            r#"["https://lifts.example/"]"#
        );

        let migration_0037 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0037"))
            .expect("0037 is embedded");
        migration_0037.revert(&mut conn).expect("revert 0037");
        let reverted = [MEDICATIONS, OHIF_VIEWER, LAUNCHER, STRENGTH]
            .map(|client_id| redirects_of(&mut conn, client_id));
        assert_eq!(reverted, at_0036);
    }

    /// An install already at `0037`, holding the browser-session client under
    /// its old `wildflower-owner-browser` id and a row naming it in every table
    /// that names a client, re-keys them all when `0038` runs, and every
    /// standing same-device session ends, so the Owner signs in again; one already
    /// revoked keeps its time, and a paired browser's session stands. The
    /// request column takes its new name. Reverting `0038` restores the old id
    /// and column name.
    #[test]
    fn an_install_already_at_0037_rekeys_the_browser_session_client_and_ends_owner_sessions() {
        use diesel::connection::SimpleConnection as _;
        const BROWSERS: &str = "cb9bbe139845cae9654b7909d60d274f";
        const OLD_ID: &str = "wildflower-owner-browser";
        const REVOKED_AT: &str = "2026-10-01 00:00:00+00:00";
        /// Each table that names a client, with the key of the row seeded in it.
        const CLIENT_TABLES: [(&str, &str); 6] = [
            ("authorization_requests", "id"),
            ("authorization_codes", "code"),
            ("authorization_code_grants", "id"),
            ("device_grants", "id"),
            ("refresh_token_families", "family_id"),
            ("launch_contexts", "nonce"),
        ];

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0037"),
        )
        .expect("migrate to 0037");
        conn.batch_execute(&format!(
            "INSERT INTO clients \
             (client_id, name, kind, redirect_uris, allowed_scopes, allowed_grant_types, \
              secret_hash, registered_at, disabled_at) \
             VALUES ('{OLD_ID}', 'Wildflower (Owner browsers)', 'public', \
                     '[]', '[\"system/*.cruds\"]', '[]', NULL, \
                     '2024-01-01 00:00:00+00:00', NULL); \
             INSERT INTO authorization_requests \
             (id, grant_type, client_id, requested_scopes, requested_at, expires_at, status) \
             VALUES ('browser-row', 'authorization_code', '{OLD_ID}', '[]', \
                     '2026-10-16 00:00:00+00:00', '2026-10-16 00:10:00+00:00', 'pending'); \
             INSERT INTO authorization_codes \
             (code, request_id, client_id, redirect_uri, code_challenge, granted_scopes, \
              issued_at, expires_at, sid) \
             VALUES ('browser-row', 'browser-row', '{OLD_ID}', 'https://example/', \
                     'challenge', '[]', '2026-10-16 00:00:00+00:00', \
                     '2026-10-16 00:01:00+00:00', 'standing'); \
             INSERT INTO authorization_code_grants \
             (id, client_id, scopes, granted_at, redirect_uri) \
             VALUES ('browser-row', '{OLD_ID}', '[]', '2026-10-16T00:00:00Z', \
                     'https://example/'); \
             INSERT INTO device_grants \
             (id, client_id, scopes, granted_at, device_name) \
             VALUES ('browser-row', '{OLD_ID}', '[]', '2026-10-16T00:00:00Z', 'A laptop'); \
             INSERT INTO refresh_token_families \
             (family_id, client_id, scopes, issued_at, expires_at) \
             VALUES ('browser-row', '{OLD_ID}', '[]', '2026-10-16 00:00:00+00:00', \
                     '2026-10-17 00:00:00+00:00'); \
             INSERT INTO launch_contexts (nonce, client_id, created_at, expires_at) \
             VALUES ('browser-row', '{OLD_ID}', '2026-10-16 00:00:00+00:00', \
                     '2026-10-16 00:10:00+00:00'); \
             INSERT INTO browser_sessions \
             (sid, kind, name, scopes, created_at, expires_at, revoked_at) \
             VALUES ('standing', 'owner', NULL, '[]', '2026-10-16 00:00:00+00:00', \
                     '2026-10-16 08:00:00+00:00', NULL), \
                    ('revoked', 'owner', NULL, '[]', '2026-10-01 00:00:00+00:00', \
                     '2026-10-01 08:00:00+00:00', '{REVOKED_AT}'), \
                    ('approved', 'approved', 'A tablet', '[]', '2026-10-16 00:00:00+00:00', \
                     '2026-11-16 00:00:00+00:00', NULL)"
        ))
        .expect("the browser-session client, a row naming it per table and three sessions at 0037");
        let client_ids_of_seeded_rows = |conn: &mut SqliteConnection| {
            CLIENT_TABLES.map(|(table, key)| {
                diesel::sql_query(format!(
                    "SELECT client_id AS name FROM {table} WHERE {key} = 'browser-row'"
                ))
                .load::<Name>(conn)
                .expect("read the seeded row")
                .remove(0)
                .name
            })
        };

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0038"),
        )
        .expect("upgrade through 0038");

        assert!(column_for_client(&mut conn, "client_id", OLD_ID).is_empty());
        assert_eq!(
            column_for_client(&mut conn, "name", BROWSERS)[0].name,
            "Wildflower Browsers"
        );
        assert_eq!(client_ids_of_seeded_rows(&mut conn), [BROWSERS; 6]);
        let revoked_at_of = |conn: &mut SqliteConnection, sid: &str| {
            diesel::sql_query("SELECT revoked_at AS name FROM browser_sessions WHERE sid = ?")
                .bind::<diesel::sql_types::Text, _>(sid)
                .load::<OptionalName>(conn)
                .expect("read the session")
                .remove(0)
                .name
        };
        let ended_at = revoked_at_of(&mut conn, "standing").expect("the same-device session ended");
        assert!(
            chrono::DateTime::parse_from_str(&ended_at, "%F %T%.f%:z").is_ok(),
            "{ended_at} is in the diesel chrono text encoding"
        );
        assert_eq!(
            revoked_at_of(&mut conn, "revoked").as_deref(),
            Some(REVOKED_AT)
        );
        assert_eq!(revoked_at_of(&mut conn, "approved"), None);
        diesel::sql_query("SELECT decidable_in_requesting_browser FROM authorization_requests")
            .execute(&mut conn)
            .expect("the column has its new name");

        let migration_0038 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0038"))
            .expect("0038 is embedded");
        migration_0038.revert(&mut conn).expect("revert 0038");
        assert_eq!(column_for_client(&mut conn, "client_id", OLD_ID).len(), 1);
        assert!(column_for_client(&mut conn, "client_id", BROWSERS).is_empty());
        assert_eq!(client_ids_of_seeded_rows(&mut conn), [OLD_ID; 6]);
        diesel::sql_query("SELECT requested_by_owner_browser FROM authorization_requests")
            .execute(&mut conn)
            .expect("the column has its old name");
    }

    /// An install already at `0038` renames the Strength clients to
    /// Wildflower Strength when `0039` runs: a client still holding the name
    /// `0035` wrote takes the product's, and one whose name is anything else
    /// keeps it. Reverting `0039` restores the `0035` names.
    #[test]
    fn an_install_already_at_0038_renames_the_strength_clients() {
        use diesel::connection::SimpleConnection as _;
        const STRENGTH: &str = "bdf9fc5cb5a28c6683b49896b0ef8a75";
        const STRENGTH_DEV: &str = "8467e680a05f1e92e22864e923144e5a";

        let name_of = |conn: &mut SqliteConnection, client_id: &str| {
            column_for_client(conn, "name", client_id)[0].name.clone()
        };
        let migration_0039 = || {
            MIGRATIONS
                .migrations()
                .expect("embedded migrations")
                .into_iter()
                .find(|migration| migration.name().version() == MigrationVersion::from("0039"))
                .expect("0039 is embedded")
        };
        for (dev_name, dev_name_after) in [
            ("Strength (Dev)", "Wildflower Strength (Dev)"),
            ("My lifts", "My lifts"),
        ] {
            let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
            wildflowerhealthio_persistence::run_diesel_migrations(
                &mut conn,
                MIGRATION_NAMESPACE,
                MigrationsThrough("0038"),
            )
            .expect("migrate to 0038");
            conn.batch_execute(&format!(
                "INSERT INTO clients \
                 (client_id, name, kind, redirect_uris, allowed_scopes, allowed_grant_types, \
                  secret_hash, registered_at, disabled_at) \
                 VALUES ('{STRENGTH_DEV}', '{dev_name}', 'public', \
                         '[\"http://localhost:5199/\"]', '[\"launch\"]', \
                         '[\"authorization_code\"]', NULL, '2024-01-01 00:00:00+00:00', NULL)"
            ))
            .expect("the dev client at 0038");
            assert_eq!(name_of(&mut conn, STRENGTH), "Strength");

            wildflowerhealthio_persistence::run_diesel_migrations(
                &mut conn,
                MIGRATION_NAMESPACE,
                MigrationsThrough("0039"),
            )
            .expect("upgrade through 0039");
            assert_eq!(name_of(&mut conn, STRENGTH), "Wildflower Strength");
            assert_eq!(name_of(&mut conn, STRENGTH_DEV), dev_name_after);

            migration_0039().revert(&mut conn).expect("revert 0039");
            assert_eq!(name_of(&mut conn, STRENGTH), "Strength");
            assert_eq!(name_of(&mut conn, STRENGTH_DEV), dev_name);
        }
    }

    /// An install already at `0039` gains `browser_sessions.last_seen_at` when
    /// `0040` runs, each session's backfilled to its `created_at` and the rest
    /// of the row kept, `revoked_at` included. The rebuilt table still takes
    /// only the two kinds. Reverting `0040` drops the column again.
    #[test]
    fn an_install_already_at_0039_backfills_browser_session_last_seen() {
        use diesel::connection::SimpleConnection as _;
        const CREATED_AT: &str = "2026-10-16 00:00:00+00:00";
        const REVOKED_AT: &str = "2026-10-16 01:00:00+00:00";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0039"),
        )
        .expect("migrate to 0039");
        conn.batch_execute(&format!(
            "INSERT INTO browser_sessions \
             (sid, kind, name, scopes, created_at, expires_at, revoked_at) \
             VALUES ('standing', 'owner', NULL, '[\"system/*.cruds\"]', '{CREATED_AT}', \
                     '2026-10-16 08:00:00+00:00', NULL), \
                    ('revoked', 'approved', 'A tablet', '[]', '2026-10-01 00:00:00+00:00', \
                     '2026-11-01 00:00:00+00:00', '{REVOKED_AT}')"
        ))
        .expect("two sessions at 0039");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0040"),
        )
        .expect("upgrade through 0040");

        let column_of = |conn: &mut SqliteConnection, column: &str, sid: &str| {
            diesel::sql_query(format!(
                "SELECT {column} AS name FROM browser_sessions WHERE sid = ?"
            ))
            .bind::<diesel::sql_types::Text, _>(sid)
            .load::<OptionalName>(conn)
            .expect("read the session")
            .remove(0)
            .name
        };
        assert_eq!(
            column_of(&mut conn, "last_seen_at", "standing").as_deref(),
            Some(CREATED_AT)
        );
        assert_eq!(
            column_of(&mut conn, "last_seen_at", "revoked").as_deref(),
            Some("2026-10-01 00:00:00+00:00")
        );
        assert_eq!(
            column_of(&mut conn, "revoked_at", "revoked").as_deref(),
            Some(REVOKED_AT)
        );
        assert_eq!(
            column_of(&mut conn, "name", "revoked").as_deref(),
            Some("A tablet")
        );
        assert!(
            conn.batch_execute(&format!(
                "INSERT INTO browser_sessions \
                 (sid, kind, name, scopes, created_at, expires_at, last_seen_at) \
                 VALUES ('odd', 'other', NULL, '[]', '{CREATED_AT}', '{CREATED_AT}', \
                         '{CREATED_AT}')"
            ))
            .is_err(),
            "the kind CHECK survives the rebuild"
        );

        let migration_0040 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0040"))
            .expect("0040 is embedded");
        migration_0040.revert(&mut conn).expect("revert 0040");
        assert!(
            diesel::sql_query("SELECT last_seen_at FROM browser_sessions")
                .execute(&mut conn)
                .is_err(),
            "the column is gone"
        );
        assert_eq!(
            column_of(&mut conn, "created_at", "standing").as_deref(),
            Some(CREATED_AT)
        );
    }

    /// An install already at `0040` widens Wildflower Authorization's client
    /// to the browser-session scopes when `0041` runs; one whose scopes the
    /// Owner changed keeps them. Reverting `0041` restores `0031`'s set.
    #[test]
    fn an_install_already_at_0040_widens_the_authorization_web_client() {
        use diesel::connection::SimpleConnection as _;
        const AUTHORIZATION_WEB: &str = "7277e898bee8ac81ea44788236e619a5";
        const AT_0040: &str =
            r#"["openid","wildflower/Grant.rd","wildflower/Client.ru","wildflower/Token.d"]"#;
        let migrated_through_0040 = || {
            let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
            wildflowerhealthio_persistence::run_diesel_migrations(
                &mut conn,
                MIGRATION_NAMESPACE,
                MigrationsThrough("0040"),
            )
            .expect("migrate to 0040");
            conn
        };

        let mut conn = migrated_through_0040();
        assert_eq!(allowed_scopes_of(&mut conn, AUTHORIZATION_WEB), AT_0040);
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0041"),
        )
        .expect("upgrade through 0041");
        assert_eq!(
            allowed_scopes_of(&mut conn, AUTHORIZATION_WEB),
            r#"["openid","wildflower/Grant.rd","wildflower/Client.ru","wildflower/Token.d","wildflower/BrowserSession.rd"]"#,
        );
        let migration_0041 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0041"))
            .expect("0041 is embedded");
        migration_0041.revert(&mut conn).expect("revert 0041");
        assert_eq!(allowed_scopes_of(&mut conn, AUTHORIZATION_WEB), AT_0040);

        let mut changed = migrated_through_0040();
        changed
            .batch_execute(&format!(
                "UPDATE clients SET allowed_scopes = '[\"openid\"]' \
                 WHERE client_id = '{AUTHORIZATION_WEB}'"
            ))
            .expect("the Owner changed the scopes at 0040");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut changed,
            MIGRATION_NAMESPACE,
            MIGRATIONS,
        )
        .expect("upgrade through 0041");
        assert_eq!(
            allowed_scopes_of(&mut changed, AUTHORIZATION_WEB),
            r#"["openid"]"#
        );
    }

    /// An install already at `0061` widens Wildflower Authorization's client
    /// to `wildflower/Client.d`, which a reset of the server's apps takes,
    /// when `0062` runs; one whose scopes the Owner changed keeps them.
    /// Reverting `0062` restores `0041`'s set.
    #[test]
    fn an_install_already_at_0061_widens_the_authorization_web_client_to_client_delete() {
        use diesel::connection::SimpleConnection as _;
        const AUTHORIZATION_WEB: &str = "7277e898bee8ac81ea44788236e619a5";
        const AT_0061: &str = r#"["openid","wildflower/Grant.rd","wildflower/Client.ru","wildflower/Token.d","wildflower/BrowserSession.rd"]"#;
        let migrated_through_0061 = || {
            let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
            wildflowerhealthio_persistence::run_diesel_migrations(
                &mut conn,
                MIGRATION_NAMESPACE,
                MigrationsThrough("0061"),
            )
            .expect("migrate to 0061");
            conn
        };

        let mut conn = migrated_through_0061();
        assert_eq!(allowed_scopes_of(&mut conn, AUTHORIZATION_WEB), AT_0061);
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0062"),
        )
        .expect("upgrade through 0062");
        assert_eq!(
            allowed_scopes_of(&mut conn, AUTHORIZATION_WEB),
            r#"["openid","wildflower/Grant.rd","wildflower/Client.rud","wildflower/Token.d","wildflower/BrowserSession.rd"]"#,
        );
        let migration_0062 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0062"))
            .expect("0062 is embedded");
        migration_0062.revert(&mut conn).expect("revert 0062");
        assert_eq!(allowed_scopes_of(&mut conn, AUTHORIZATION_WEB), AT_0061);

        let mut changed = migrated_through_0061();
        changed
            .batch_execute(&format!(
                "UPDATE clients SET allowed_scopes = '[\"openid\"]' \
                 WHERE client_id = '{AUTHORIZATION_WEB}'"
            ))
            .expect("the Owner changed the scopes at 0061");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut changed,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0062"),
        )
        .expect("upgrade through 0062");
        assert_eq!(
            allowed_scopes_of(&mut changed, AUTHORIZATION_WEB),
            r#"["openid"]"#
        );
    }

    /// An install already at `0041`, holding what the code flow minted with no
    /// browser session, has it ended when `0042` runs: a live sessionless
    /// code-flow family expires now and its unconsumed token is stamped
    /// consumed, a sessionless code is dropped and a sessionless pending
    /// code-flow request expires. A family already dead keeps its times, and a
    /// family made in a session or by the device flow keeps going, as do the
    /// code and requests made in a session or by a device. Reverting `0042`
    /// makes a code's `sid` nullable again.
    #[test]
    fn an_install_already_at_0041_ends_its_sessionless_code_flow() {
        use diesel::connection::SimpleConnection as _;
        const FUTURE: &str = "2999-01-01 00:00:00+00:00";
        const PAST: &str = "2026-01-01 00:00:00+00:00";
        const EARLIER: &str = "2025-12-01 00:00:00+00:00";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0041"),
        )
        .expect("migrate to 0041");
        conn.batch_execute(&format!(
            "INSERT INTO refresh_token_families \
             (family_id, client_id, scopes, issued_at, expires_at, authorization_code_hash, sid) \
             VALUES ('code-sessionless', 'app', '[]', '{EARLIER}', '{FUTURE}', 'hash-1', NULL), \
                    ('code-dead', 'app', '[]', '{EARLIER}', '{PAST}', 'hash-2', NULL), \
                    ('code-in-session', 'app', '[]', '{EARLIER}', '{FUTURE}', 'hash-3', 'sid-1'), \
                    ('device', 'device-app', '[]', '{EARLIER}', '{FUTURE}', NULL, NULL); \
             INSERT INTO refresh_tokens (token_hash, family_id, issued_at, consumed_at) \
             VALUES ('spent', 'code-sessionless', '{EARLIER}', '{EARLIER}'), \
                    ('live', 'code-sessionless', '{EARLIER}', NULL), \
                    ('dead', 'code-dead', '{EARLIER}', NULL), \
                    ('in-session', 'code-in-session', '{EARLIER}', NULL), \
                    ('device', 'device', '{EARLIER}', NULL); \
             INSERT INTO authorization_codes \
             (code, request_id, client_id, redirect_uri, code_challenge, granted_scopes, \
              issued_at, expires_at, sid) \
             VALUES ('sessionless', 'sessionless', 'app', 'https://example/', 'challenge', \
                     '[]', '{EARLIER}', '{FUTURE}', NULL), \
                    ('in-session', 'in-session', 'app', 'https://example/', 'challenge', \
                     '[]', '{EARLIER}', '{FUTURE}', 'sid-1'); \
             INSERT INTO authorization_requests \
             (id, grant_type, client_id, requested_scopes, requested_at, expires_at, status, sid) \
             VALUES ('sessionless', 'authorization_code', 'app', '[]', '{EARLIER}', '{FUTURE}', \
                     'pending', NULL), \
                    ('in-session', 'authorization_code', 'app', '[]', '{EARLIER}', '{FUTURE}', \
                     'pending', 'sid-1'), \
                    ('device', 'device_code', 'device-app', '[]', '{EARLIER}', '{FUTURE}', \
                     'pending', NULL)"
        ))
        .expect("families, tokens, codes and requests at 0041");
        let read = |conn: &mut SqliteConnection, query: &str| {
            diesel::sql_query(query)
                .load::<OptionalName>(conn)
                .expect("read")
                .into_iter()
                .map(|row| row.name)
                .collect::<Vec<_>>()
        };
        let family_expiry = |conn: &mut SqliteConnection, family_id: &str| {
            read(
                conn,
                &format!(
                    "SELECT expires_at AS name FROM refresh_token_families \
                     WHERE family_id = '{family_id}'"
                ),
            )
            .remove(0)
            .expect("an expiry")
        };
        let consumed_at = |conn: &mut SqliteConnection, token_hash: &str| {
            read(
                conn,
                &format!(
                    "SELECT consumed_at AS name FROM refresh_tokens \
                     WHERE token_hash = '{token_hash}'"
                ),
            )
            .remove(0)
        };

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0042"),
        )
        .expect("upgrade through 0042");

        let ended_at = family_expiry(&mut conn, "code-sessionless");
        let ended_at_time = chrono::DateTime::parse_from_str(&ended_at, "%F %T%.f%:z")
            .unwrap_or_else(|_| panic!("{ended_at} is in the diesel chrono text encoding"));
        assert!(ended_at_time <= chrono::Utc::now(), "the family ended");
        assert_eq!(consumed_at(&mut conn, "live"), Some(ended_at));
        assert_eq!(consumed_at(&mut conn, "spent").as_deref(), Some(EARLIER));
        assert_eq!(family_expiry(&mut conn, "code-dead"), PAST);
        assert_eq!(consumed_at(&mut conn, "dead"), None);
        for (family_id, token_hash) in [("code-in-session", "in-session"), ("device", "device")] {
            assert_eq!(family_expiry(&mut conn, family_id), FUTURE, "{family_id}");
            assert_eq!(consumed_at(&mut conn, token_hash), None, "{token_hash}");
        }
        assert_eq!(
            read(&mut conn, "SELECT code AS name FROM authorization_codes"),
            [Some("in-session".to_owned())]
        );
        assert_eq!(
            read(
                &mut conn,
                "SELECT id || ':' || status AS name FROM authorization_requests ORDER BY id"
            ),
            [
                Some("device:pending".to_owned()),
                Some("in-session:pending".to_owned()),
                Some("sessionless:expired".to_owned()),
            ]
        );
        let insert_sessionless_code = |conn: &mut SqliteConnection| {
            conn.batch_execute(&format!(
                "INSERT INTO authorization_codes \
                 (code, request_id, client_id, redirect_uri, code_challenge, granted_scopes, \
                  issued_at, expires_at, sid) \
                 VALUES ('another', 'another', 'app', 'https://example/', 'challenge', '[]', \
                         '{EARLIER}', '{FUTURE}', NULL)"
            ))
        };
        assert!(
            insert_sessionless_code(&mut conn).is_err(),
            "a code names its session"
        );

        let migration_0042 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0042"))
            .expect("0042 is embedded");
        migration_0042.revert(&mut conn).expect("revert 0042");
        insert_sessionless_code(&mut conn).expect("a code's sid is nullable again");
        assert_eq!(
            read(
                &mut conn,
                "SELECT code AS name FROM authorization_codes ORDER BY code"
            ),
            [Some("another".to_owned()), Some("in-session".to_owned())]
        );
    }

    /// An install already at `0042` gains
    /// `authorization_requests.session_shortfall_acknowledged` when `0043`
    /// runs: every existing request, of either flow, reads as acknowledged,
    /// so none is hidden from the Owner. Reverting `0043` drops the column and
    /// `session_shortfall_acknowledgements`.
    #[test]
    fn an_install_already_at_0042_acknowledges_every_existing_request() {
        use diesel::connection::SimpleConnection as _;
        const AT: &str = "2026-10-18 00:00:00+00:00";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0042"),
        )
        .expect("migrate to 0042");
        conn.batch_execute(&format!(
            "INSERT INTO authorization_requests \
             (id, grant_type, client_id, requested_scopes, requested_at, expires_at, status, sid) \
             VALUES ('code', 'authorization_code', 'app', '[]', '{AT}', '{AT}', 'pending', \
                     'sid-1'), \
                    ('device', 'device_code', 'device-app', '[]', '{AT}', '{AT}', 'pending', \
                     NULL)"
        ))
        .expect("two requests at 0042");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0043"),
        )
        .expect("upgrade through 0043");
        let acknowledged = diesel::sql_query(
            "SELECT CAST(session_shortfall_acknowledged AS TEXT) AS name \
             FROM authorization_requests ORDER BY id",
        )
        .load::<OptionalName>(&mut conn)
        .expect("read the column")
        .into_iter()
        .map(|row| row.name)
        .collect::<Vec<_>>();
        assert_eq!(acknowledged, [Some("1".to_owned()), Some("1".to_owned())]);

        let migration_0043 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0043"))
            .expect("0043 is embedded");
        migration_0043.revert(&mut conn).expect("revert 0043");
        assert!(
            diesel::sql_query("SELECT session_shortfall_acknowledged FROM authorization_requests")
                .execute(&mut conn)
                .is_err(),
            "the column is gone"
        );
        assert!(
            diesel::sql_query("SELECT sid FROM session_shortfall_acknowledgements")
                .execute(&mut conn)
                .is_err(),
            "the table is gone"
        );
    }

    /// An install already at `0043` loses its stored `expired` status when
    /// `0044` runs: an approved request a poll redeemed (it carries its
    /// `granted_scopes`) becomes `claimed`, and any other `expired` row (a
    /// request `0042` ended) is deleted, as is a code request from before the
    /// browser-session flow (no `sid`). The `code_challenge_method` column,
    /// always `S256`, goes. Reverting `0044` brings the column back as `S256`
    /// on every code row and stores a claim as `expired` again.
    #[test]
    fn an_install_already_at_0043_claims_redeemed_requests_and_drops_the_rest() {
        use diesel::connection::SimpleConnection as _;
        const AT: &str = "2026-10-18 00:00:00+00:00";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0043"),
        )
        .expect("migrate to 0043");
        conn.batch_execute(&format!(
            "INSERT INTO authorization_requests \
             (id, grant_type, client_id, requested_scopes, requested_at, expires_at, status, \
              granted_scopes, user_code, code_challenge, code_challenge_method, sid, \
              redirect_uri, client_state) \
             VALUES ('redeemed', 'device_code', 'device-app', '[]', '{AT}', '{AT}', 'expired', \
                     '[\"openid\"]', 'UC-1', NULL, NULL, NULL, NULL, NULL), \
                    ('ended', 'authorization_code', 'app', '[]', '{AT}', '{AT}', 'expired', \
                     NULL, NULL, 'challenge', 'S256', NULL, 'https://app.example/cb', 's'), \
                    ('pre-session', 'authorization_code', 'app', '[]', '{AT}', '{AT}', \
                     'approved', '[\"openid\"]', NULL, 'challenge', 'S256', NULL, \
                     'https://app.example/cb', 's'), \
                    ('pending', 'authorization_code', 'app', '[]', '{AT}', '{AT}', 'pending', \
                     NULL, NULL, 'challenge', 'S256', 'sid-1', 'https://app.example/cb', 's')"
        ))
        .expect("requests at 0043");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0044"),
        )
        .expect("upgrade through 0044");
        let statuses = |conn: &mut SqliteConnection| {
            diesel::sql_query(
                "SELECT id || ':' || status AS name FROM authorization_requests ORDER BY id",
            )
            .load::<Name>(conn)
            .expect("read")
            .into_iter()
            .map(|row| row.name)
            .collect::<Vec<_>>()
        };
        assert_eq!(statuses(&mut conn), ["pending:pending", "redeemed:claimed"]);
        assert!(
            diesel::sql_query("SELECT code_challenge_method FROM authorization_requests")
                .execute(&mut conn)
                .is_err(),
            "the method column is gone"
        );

        let migration_0044 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0044"))
            .expect("0044 is embedded");
        migration_0044.revert(&mut conn).expect("revert 0044");
        assert_eq!(statuses(&mut conn), ["pending:pending", "redeemed:expired"]);
        let methods = diesel::sql_query(
            "SELECT code_challenge_method AS name FROM authorization_requests ORDER BY id",
        )
        .load::<OptionalName>(&mut conn)
        .expect("read the method column")
        .into_iter()
        .map(|row| row.name)
        .collect::<Vec<_>>();
        assert_eq!(methods, [Some("S256".to_owned()), None]);
    }

    /// An install already at `0044` gains `clients.registration_source` when
    /// `0045` runs, every existing row trusted on first use; seeding's upsert
    /// then marks the rows it owns server-defined on the next boot. Reverting
    /// `0045` drops the column.
    #[test]
    fn an_install_already_at_0044_starts_every_client_trusted_on_first_use() {
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0044"),
        )
        .expect("migrate to 0044");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0045"),
        )
        .expect("upgrade through 0045");
        let sources = diesel::sql_query("SELECT DISTINCT registration_source AS name FROM clients")
            .load::<Name>(&mut conn)
            .expect("read the column")
            .into_iter()
            .map(|row| row.name)
            .collect::<Vec<_>>();
        assert_eq!(sources, ["trusted_on_first_use"]);

        let migration_0045 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0045"))
            .expect("0045 is embedded");
        migration_0045.revert(&mut conn).expect("revert 0045");
        assert!(
            diesel::sql_query("SELECT registration_source FROM clients")
                .execute(&mut conn)
                .is_err(),
            "the column is gone"
        );
    }

    /// An install already at `0045` renames each browser session's `kind`
    /// when `0046` runs: `owner` becomes `same_device` and `approved` becomes
    /// `paired`, and the rest of each row is kept, `revoked_at` included. The
    /// rebuilt table takes only the new kinds. Reverting `0046` maps them
    /// back.
    #[test]
    fn an_install_already_at_0045_renames_the_browser_session_kinds() {
        use diesel::connection::SimpleConnection as _;
        const CREATED_AT: &str = "2026-10-16 00:00:00+00:00";
        const LAST_SEEN_AT: &str = "2026-10-16 02:00:00+00:00";
        const REVOKED_AT: &str = "2026-10-16 03:00:00+00:00";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0045"),
        )
        .expect("migrate to 0045");
        conn.batch_execute(&format!(
            "INSERT INTO browser_sessions \
             (sid, kind, name, scopes, created_at, expires_at, revoked_at, last_seen_at) \
             VALUES ('same-device', 'owner', NULL, '[\"system/*.cruds\"]', '{CREATED_AT}', \
                     '2026-10-16 08:00:00+00:00', NULL, '{LAST_SEEN_AT}'), \
                    ('paired', 'approved', 'A tablet', '[\"wildflower/launch\"]', \
                     '{CREATED_AT}', '2026-10-17 00:00:00+00:00', NULL, '{LAST_SEEN_AT}'), \
                    ('revoked', 'approved', 'A phone', '[]', '{CREATED_AT}', \
                     '2026-10-17 00:00:00+00:00', '{REVOKED_AT}', '{CREATED_AT}')"
        ))
        .expect("three sessions at 0045");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0046"),
        )
        .expect("upgrade through 0046");

        let column_of = |conn: &mut SqliteConnection, column: &str, sid: &str| {
            diesel::sql_query(format!(
                "SELECT {column} AS name FROM browser_sessions WHERE sid = ?"
            ))
            .bind::<diesel::sql_types::Text, _>(sid)
            .load::<OptionalName>(conn)
            .expect("read the session")
            .remove(0)
            .name
        };
        assert_eq!(
            column_of(&mut conn, "kind", "same-device").as_deref(),
            Some("same_device")
        );
        assert_eq!(
            column_of(&mut conn, "kind", "paired").as_deref(),
            Some("paired")
        );
        assert_eq!(
            column_of(&mut conn, "kind", "revoked").as_deref(),
            Some("paired")
        );
        assert_eq!(column_of(&mut conn, "name", "same-device"), None);
        assert_eq!(
            column_of(&mut conn, "scopes", "same-device").as_deref(),
            Some("[\"system/*.cruds\"]")
        );
        assert_eq!(
            column_of(&mut conn, "name", "paired").as_deref(),
            Some("A tablet")
        );
        assert_eq!(
            column_of(&mut conn, "expires_at", "paired").as_deref(),
            Some("2026-10-17 00:00:00+00:00")
        );
        assert_eq!(
            column_of(&mut conn, "last_seen_at", "paired").as_deref(),
            Some(LAST_SEEN_AT)
        );
        assert_eq!(column_of(&mut conn, "revoked_at", "paired"), None);
        assert_eq!(
            column_of(&mut conn, "revoked_at", "revoked").as_deref(),
            Some(REVOKED_AT)
        );
        assert_eq!(
            column_of(&mut conn, "created_at", "revoked").as_deref(),
            Some(CREATED_AT)
        );
        assert!(
            conn.batch_execute(&format!(
                "INSERT INTO browser_sessions \
                 (sid, kind, name, scopes, created_at, expires_at, last_seen_at) \
                 VALUES ('old', 'owner', NULL, '[]', '{CREATED_AT}', '{CREATED_AT}', \
                         '{CREATED_AT}')"
            ))
            .is_err(),
            "the rebuilt CHECK refuses the old kinds"
        );
        assert!(
            conn.batch_execute(&format!(
                "INSERT INTO browser_sessions \
                 (sid, kind, name, scopes, created_at, expires_at, last_seen_at) \
                 VALUES ('same-device', 'same_device', NULL, '[]', '{CREATED_AT}', \
                         '{CREATED_AT}', '{CREATED_AT}')"
            ))
            .is_err(),
            "sid stays the primary key"
        );

        let migration_0046 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0046"))
            .expect("0046 is embedded");
        migration_0046.revert(&mut conn).expect("revert 0046");
        assert_eq!(
            column_of(&mut conn, "kind", "same-device").as_deref(),
            Some("owner")
        );
        assert_eq!(
            column_of(&mut conn, "kind", "paired").as_deref(),
            Some("approved")
        );
        assert_eq!(
            column_of(&mut conn, "revoked_at", "revoked").as_deref(),
            Some(REVOKED_AT)
        );
    }

    /// An install already at `0046` gives a code request waiting on its
    /// browser's limited page (`pending`, unacknowledged) its own status when
    /// `0047` runs, `awaiting_limited_page`, and drops
    /// `session_shortfall_acknowledged`. Every other in-flight row keeps its
    /// status and columns: an acknowledged pending code request, an approved
    /// one, a pending device request, an approved one its poll hasn't claimed
    /// yet (its approval, name and last poll), a claimed pairing, and a denied
    /// device request sharing its `user_code` with a pending one. The partial
    /// unique index on a pending `user_code` still holds. Reverting `0047`
    /// brings the column back and the waiting request to `pending`, unset.
    #[test]
    fn an_install_already_at_0046_gives_the_limited_page_its_own_status() {
        use diesel::connection::SimpleConnection as _;
        const AT: &str = "2026-10-20 00:00:00+00:00";
        const UNTIL: &str = "2026-10-20 00:05:00+00:00";
        const POLLED_AT: &str = "2026-10-20 00:01:00+00:00";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0046"),
        )
        .expect("migrate to 0046");
        conn.batch_execute(&format!(
            "INSERT INTO authorization_requests \
             (id, grant_type, client_id, requested_scopes, code_challenge, redirect_uri, \
              client_state, user_code, requested_at, expires_at, last_polled_at, status, \
              granted_scopes, patient, device_name, sid, session_shortfall_acknowledged) \
             VALUES \
             ('code-waiting', 'authorization_code', 'app', '[\"read\"]', 'challenge', \
              'https://app.example/cb', 's', NULL, '{AT}', '{UNTIL}', NULL, 'pending', \
              NULL, NULL, NULL, 'sid-1', 0), \
             ('code-pending', 'authorization_code', 'app', '[\"read\"]', 'challenge', \
              'https://app.example/cb', 's', NULL, '{AT}', '{UNTIL}', NULL, 'pending', \
              NULL, NULL, NULL, 'sid-1', 1), \
             ('code-approved', 'authorization_code', 'app', '[\"read\"]', 'challenge', \
              'https://app.example/cb', 's', NULL, '{AT}', '{UNTIL}', NULL, 'approved', \
              '[\"read\"]', 'Patient/1', NULL, 'sid-1', 1), \
             ('device-pending', 'device_code', 'device-app', '[\"openid\"]', NULL, NULL, \
              NULL, 'SAME-CODE', '{AT}', '{UNTIL}', '{POLLED_AT}', 'pending', NULL, NULL, \
              NULL, NULL, 1), \
             ('device-approved', 'device_code', 'device-app', '[\"openid\"]', NULL, NULL, \
              NULL, 'APPR-OVED', '{AT}', '{UNTIL}', '{POLLED_AT}', 'approved', \
              '[\"openid\"]', 'Patient/2', 'Kitchen iPad', NULL, 1), \
             ('pairing-claimed', 'browser_pairing', 'browser-session', '[]', NULL, NULL, \
              NULL, 'PAIR-CODE', '{AT}', '{UNTIL}', NULL, 'claimed', \
              '[\"wildflower/launch\"]', NULL, 'Firefox on Linux', NULL, 1), \
             ('device-denied', 'device_code', 'device-app', '[\"openid\"]', NULL, NULL, \
              NULL, 'SAME-CODE', '{AT}', '{UNTIL}', NULL, 'denied', NULL, NULL, NULL, \
              NULL, 1)"
        ))
        .expect("in-flight requests at 0046");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0047"),
        )
        .expect("upgrade through 0047");
        let rows = |conn: &mut SqliteConnection, columns: &str| {
            diesel::sql_query(format!(
                "SELECT id || ':' || {columns} AS name FROM authorization_requests ORDER BY id"
            ))
            .load::<Name>(conn)
            .expect("read the requests")
            .into_iter()
            .map(|row| row.name)
            .collect::<Vec<_>>()
        };
        assert_eq!(
            rows(&mut conn, "status"),
            [
                "code-approved:approved",
                "code-pending:pending",
                "code-waiting:awaiting_limited_page",
                "device-approved:approved",
                "device-denied:denied",
                "device-pending:pending",
                "pairing-claimed:claimed",
            ]
        );
        assert_eq!(
            rows(
                &mut conn,
                "COALESCE(granted_scopes, '-') || ':' || COALESCE(patient, '-') || ':' || \
                 COALESCE(device_name, '-') || ':' || COALESCE(last_polled_at, '-') || ':' || \
                 COALESCE(user_code, '-')"
            ),
            [
                "code-approved:[\"read\"]:Patient/1:-:-:-",
                "code-pending:-:-:-:-:-",
                "code-waiting:-:-:-:-:-",
                format!(
                    "device-approved:[\"openid\"]:Patient/2:Kitchen iPad:{POLLED_AT}:APPR-OVED"
                )
                .as_str(),
                "device-denied:-:-:-:-:SAME-CODE",
                format!("device-pending:-:-:-:{POLLED_AT}:SAME-CODE").as_str(),
                "pairing-claimed:[\"wildflower/launch\"]:-:Firefox on Linux:-:PAIR-CODE",
            ]
        );
        assert!(
            diesel::sql_query("SELECT session_shortfall_acknowledged FROM authorization_requests")
                .execute(&mut conn)
                .is_err(),
            "the column is gone"
        );
        let plant_on_same_code = |conn: &mut SqliteConnection, id: &str, status: &str| {
            conn.batch_execute(&format!(
                "INSERT INTO authorization_requests \
                 (id, grant_type, client_id, requested_scopes, user_code, requested_at, \
                  expires_at, status) \
                 VALUES ('{id}', 'device_code', 'device-app', '[]', 'SAME-CODE', '{AT}', \
                         '{UNTIL}', '{status}')"
            ))
        };
        assert!(
            plant_on_same_code(&mut conn, "another-pending", "pending").is_err(),
            "a second pending request on a code collides"
        );
        plant_on_same_code(&mut conn, "another-denied", "denied")
            .expect("a decided request shares a code");

        let migration_0047 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0047"))
            .expect("0047 is embedded");
        migration_0047.revert(&mut conn).expect("revert 0047");
        let reverted = rows(
            &mut conn,
            "status || ':' || CAST(session_shortfall_acknowledged AS TEXT)",
        );
        assert!(reverted.contains(&"code-waiting:pending:0".to_owned()));
        assert!(reverted.contains(&"code-pending:pending:1".to_owned()));
        assert!(reverted.contains(&"device-pending:pending:1".to_owned()));
    }

    /// An install already at `0047` splits `authorization_requests` in two
    /// when `0048` runs: code requests into `code_authorization_requests`,
    /// device requests and browser pairings into `user_code_requests` (their
    /// `grant_type` becoming `flow`). Every in-flight shape lands in its table
    /// with every column, id and timestamp as it was: a code request awaiting
    /// the limited page, a pending one with a launch and patient, an approved
    /// one, a denied one; a pending device request, an approved one its poll
    /// hasn't claimed (approval, name and last poll), a claimed one, and a
    /// denied one sharing its `user_code` with the pending one; a pending,
    /// approved and claimed pairing. The old table goes, the new indexes and
    /// CHECKs hold, and reverting `0048` rebuilds the one table, row for row.
    #[test]
    fn an_install_already_at_0047_splits_the_authorization_requests() {
        use diesel::connection::SimpleConnection as _;
        const AT: &str = "2026-10-20 00:00:00+00:00";
        const UNTIL: &str = "2026-10-20 00:05:00+00:00";
        const POLLED_AT: &str = "2026-10-20 00:01:00+00:00";
        /// Every column the code flow has, as one string.
        const CODE_COLUMNS: &str = "id || '|' || client_id || '|' || requested_scopes || '|' || \
             requested_at || '|' || expires_at || '|' || status || '|' || \
             COALESCE(granted_scopes, '-') || '|' || COALESCE(patient, '-') || '|' || \
             redirect_uri || '|' || code_challenge || '|' || client_state || '|' || sid || '|' || \
             COALESCE(launch, '-') || '|' || COALESCE(launch_bound_patient, '-') || '|' || \
             pre_approved_scopes || '|' || decidable_in_requesting_browser";
        /// Every column the user-code flows have, as one string, the flow
        /// read from `{flow}`.
        const USER_CODE_COLUMNS: &str = "id || '|' || {flow} || '|' || client_id || '|' || \
             requested_scopes || '|' || requested_at || '|' || expires_at || '|' || status || \
             '|' || COALESCE(granted_scopes, '-') || '|' || COALESCE(patient, '-') || '|' || \
             user_code || '|' || COALESCE(device_name, '-') || '|' || \
             COALESCE(last_polled_at, '-')";
        /// Every column of the one table, as one string.
        const ONE_TABLE_COLUMNS: &str = "id || '|' || grant_type || '|' || client_id || '|' || \
             requested_scopes || '|' || COALESCE(code_challenge, '-') || '|' || \
             COALESCE(redirect_uri, '-') || '|' || COALESCE(client_state, '-') || '|' || \
             COALESCE(user_code, '-') || '|' || pre_approved_scopes || '|' || requested_at || \
             '|' || expires_at || '|' || COALESCE(last_polled_at, '-') || '|' || status || '|' || \
             COALESCE(granted_scopes, '-') || '|' || COALESCE(patient, '-') || '|' || \
             COALESCE(device_name, '-') || '|' || COALESCE(launch, '-') || '|' || \
             COALESCE(launch_bound_patient, '-') || '|' || decidable_in_requesting_browser || \
             '|' || COALESCE(sid, '-')";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0047"),
        )
        .expect("migrate to 0047");
        conn.batch_execute(&format!(
            "INSERT INTO authorization_requests \
             (id, grant_type, client_id, requested_scopes, code_challenge, redirect_uri, \
              client_state, user_code, pre_approved_scopes, requested_at, expires_at, \
              last_polled_at, status, granted_scopes, patient, device_name, launch, \
              launch_bound_patient, decidable_in_requesting_browser, sid) \
             VALUES \
             ('code-waiting', 'authorization_code', 'app', '[\"read\"]', 'challenge-1', \
              'https://app.example/cb', 's-1', NULL, '[]', '{AT}', '{UNTIL}', NULL, \
              'awaiting_limited_page', NULL, NULL, NULL, NULL, NULL, 0, 'sid-1'), \
             ('code-pending', 'authorization_code', 'app', '[\"read\",\"write\"]', \
              'challenge-2', 'https://app.example/cb', 's-2', NULL, '[\"read\"]', '{AT}', \
              '{UNTIL}', NULL, 'pending', NULL, NULL, NULL, 'launch-1', 'Patient/9', 1, \
              'sid-2'), \
             ('code-approved', 'authorization_code', 'app', '[\"read\"]', 'challenge-3', \
              'https://app.example/cb', 's-3', NULL, '[]', '{AT}', '{UNTIL}', NULL, \
              'approved', '[\"read\"]', 'Patient/1', NULL, NULL, NULL, 0, 'sid-3'), \
             ('code-denied', 'authorization_code', 'app', '[\"read\"]', 'challenge-4', \
              'https://app.example/cb', 's-4', NULL, '[]', '{AT}', '{UNTIL}', NULL, \
              'denied', NULL, NULL, NULL, NULL, NULL, 0, 'sid-4'), \
             ('device-pending', 'device_code', 'device-app', '[\"openid\"]', NULL, NULL, \
              NULL, 'SAME-CODE', '[]', '{AT}', '{UNTIL}', '{POLLED_AT}', 'pending', NULL, \
              NULL, NULL, NULL, NULL, 0, NULL), \
             ('device-approved', 'device_code', 'device-app', '[\"openid\"]', NULL, NULL, \
              NULL, 'APPR-OVED', '[]', '{AT}', '{UNTIL}', '{POLLED_AT}', 'approved', \
              '[\"openid\"]', 'Patient/2', 'Kitchen iPad', NULL, NULL, 0, NULL), \
             ('device-claimed', 'device_code', 'device-app', '[\"openid\"]', NULL, NULL, \
              NULL, 'CLAI-MEDD', '[]', '{AT}', '{UNTIL}', '{POLLED_AT}', 'claimed', \
              '[\"openid\"]', NULL, 'Hallway TV', NULL, NULL, 0, NULL), \
             ('device-denied', 'device_code', 'device-app', '[\"openid\"]', NULL, NULL, \
              NULL, 'SAME-CODE', '[]', '{AT}', '{UNTIL}', NULL, 'denied', NULL, NULL, NULL, \
              NULL, NULL, 0, NULL), \
             ('pairing-pending', 'browser_pairing', 'browser-session', '[]', NULL, NULL, \
              NULL, 'PAIR-PEND', '[]', '{AT}', '{UNTIL}', NULL, 'pending', NULL, NULL, \
              'Firefox on Linux', NULL, NULL, 0, NULL), \
             ('pairing-approved', 'browser_pairing', 'browser-session', '[]', NULL, NULL, \
              NULL, 'PAIR-APPR', '[]', '{AT}', '{UNTIL}', '{POLLED_AT}', 'approved', \
              '[\"wildflower/launch\"]', NULL, 'Safari on iPad', NULL, NULL, 0, NULL), \
             ('pairing-claimed', 'browser_pairing', 'browser-session', '[]', NULL, NULL, \
              NULL, 'PAIR-CLAI', '[]', '{AT}', '{UNTIL}', NULL, 'claimed', \
              '[\"wildflower/launch\"]', NULL, 'Chrome on Windows', NULL, NULL, 0, NULL)"
        ))
        .expect("in-flight requests at 0047");
        let read = |conn: &mut SqliteConnection, query: &str| {
            diesel::sql_query(query)
                .load::<Name>(conn)
                .expect(query)
                .into_iter()
                .map(|row| row.name)
                .collect::<Vec<_>>()
        };
        let code_before = read(
            &mut conn,
            &format!(
                "SELECT {CODE_COLUMNS} AS name FROM authorization_requests \
                 WHERE grant_type = 'authorization_code' ORDER BY id"
            ),
        );
        let user_code_before = read(
            &mut conn,
            &format!(
                "SELECT {} AS name FROM authorization_requests \
                 WHERE grant_type != 'authorization_code' ORDER BY id",
                USER_CODE_COLUMNS.replace("{flow}", "grant_type")
            ),
        );
        let one_table_before = read(
            &mut conn,
            &format!("SELECT {ONE_TABLE_COLUMNS} AS name FROM authorization_requests ORDER BY id"),
        );
        assert_eq!(one_table_before.len(), 11, "every shape planted");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0048"),
        )
        .expect("upgrade through 0048");
        assert_eq!(
            read(
                &mut conn,
                "SELECT id AS name FROM code_authorization_requests ORDER BY id"
            ),
            [
                "code-approved",
                "code-denied",
                "code-pending",
                "code-waiting"
            ]
        );
        assert_eq!(
            read(
                &mut conn,
                "SELECT id AS name FROM user_code_requests ORDER BY id"
            ),
            [
                "device-approved",
                "device-claimed",
                "device-denied",
                "device-pending",
                "pairing-approved",
                "pairing-claimed",
                "pairing-pending",
            ]
        );
        assert_eq!(
            read(
                &mut conn,
                &format!(
                    "SELECT {CODE_COLUMNS} AS name FROM code_authorization_requests ORDER BY id"
                )
            ),
            code_before,
            "every code-flow column kept"
        );
        assert_eq!(
            read(
                &mut conn,
                &format!(
                    "SELECT {} AS name FROM user_code_requests ORDER BY id",
                    USER_CODE_COLUMNS.replace("{flow}", "flow")
                )
            ),
            user_code_before,
            "every user-code column kept, `grant_type` as `flow`"
        );
        assert!(
            user_code_before.contains(&format!(
                "device-approved|device_code|device-app|[\"openid\"]|{AT}|{UNTIL}|approved|\
                 [\"openid\"]|Patient/2|APPR-OVED|Kitchen iPad|{POLLED_AT}"
            )),
            "{user_code_before:#?}"
        );
        assert!(
            diesel::sql_query("SELECT id FROM authorization_requests")
                .execute(&mut conn)
                .is_err(),
            "the one table is gone"
        );
        assert_eq!(
            read(
                &mut conn,
                "SELECT name FROM sqlite_master WHERE type = 'index' \
                 AND tbl_name IN ('code_authorization_requests', 'user_code_requests') \
                 AND name NOT LIKE 'sqlite_autoindex%' ORDER BY name"
            ),
            [
                "user_code_requests_pending_user_code_uidx",
                "user_code_requests_user_code_idx",
            ]
        );
        let plant_device = |conn: &mut SqliteConnection, id: &str, flow: &str, status: &str| {
            conn.batch_execute(&format!(
                "INSERT INTO user_code_requests \
                 (id, flow, client_id, requested_scopes, requested_at, expires_at, status, \
                  user_code) \
                 VALUES ('{id}', '{flow}', 'device-app', '[]', '{AT}', '{UNTIL}', '{status}', \
                         'SAME-CODE')"
            ))
        };
        assert!(
            plant_device(&mut conn, "another-pending", "device_code", "pending").is_err(),
            "a second pending request on a code collides"
        );
        assert!(
            plant_device(&mut conn, "expired", "device_code", "expired").is_err(),
            "a status the user-code flows never have is refused"
        );
        assert!(
            plant_device(&mut conn, "code", "authorization_code", "denied").is_err(),
            "a code request is no user-code request"
        );
        assert!(
            plant_device(&mut conn, "approved-bare", "device_code", "approved").is_err(),
            "an approval without its granted scopes is refused"
        );
        plant_device(&mut conn, "another-denied", "device_code", "denied")
            .expect("a decided request shares a code");
        let plant_code = |conn: &mut SqliteConnection, id: &str, status: &str| {
            conn.batch_execute(&format!(
                "INSERT INTO code_authorization_requests \
                 (id, client_id, requested_scopes, requested_at, expires_at, status, \
                  redirect_uri, code_challenge, client_state, sid, pre_approved_scopes, \
                  decidable_in_requesting_browser) \
                 VALUES ('{id}', 'app', '[]', '{AT}', '{UNTIL}', '{status}', \
                         'https://app.example/cb', 'challenge', 's', 'sid-1', '[]', 0)"
            ))
        };
        assert!(
            plant_code(&mut conn, "claimed", "claimed").is_err(),
            "a status the code flow never has is refused"
        );
        assert!(
            plant_code(&mut conn, "approved-bare", "approved").is_err(),
            "an approval without its granted scopes is refused"
        );
        plant_code(&mut conn, "another-pending", "pending").expect("a well-formed code request");
        conn.batch_execute(
            "DELETE FROM user_code_requests WHERE id = 'another-denied'; \
             DELETE FROM code_authorization_requests WHERE id = 'another-pending'",
        )
        .expect("clear the probes");

        let migration_0048 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0048"))
            .expect("0048 is embedded");
        migration_0048.revert(&mut conn).expect("revert 0048");
        assert_eq!(
            read(
                &mut conn,
                &format!(
                    "SELECT {ONE_TABLE_COLUMNS} AS name FROM authorization_requests ORDER BY id"
                )
            ),
            one_table_before,
            "the revert rebuilds every row"
        );
        assert_eq!(
            read(
                &mut conn,
                "SELECT name FROM sqlite_master WHERE type IN ('table', 'index') \
                 AND (name LIKE 'authorization_requests%' OR name LIKE '%code_%requests%') \
                 AND name NOT LIKE 'sqlite_autoindex%' ORDER BY name"
            ),
            [
                "authorization_requests",
                "authorization_requests_pending_user_code_uidx",
                "authorization_requests_user_code_idx",
            ]
        );
        assert!(
            conn.batch_execute(&format!(
                "INSERT INTO authorization_requests \
                 (id, grant_type, client_id, requested_scopes, user_code, requested_at, \
                  expires_at, status) \
                 VALUES ('another-pending', 'device_code', 'device-app', '[]', 'SAME-CODE', \
                         '{AT}', '{UNTIL}', 'pending')"
            ))
            .is_err(),
            "a second pending request on a code still collides"
        );
    }

    /// A client row inserted after `0050` without its refresh columns, as a
    /// later seed migration listing only the registration columns would,
    /// fails safe: tied to its browser session with a two-hour idle limit.
    #[test]
    fn a_client_inserted_without_its_refresh_columns_gets_the_strict_policy() {
        use chrono::Duration;
        use diesel::connection::SimpleConnection as _;

        use crate::domain::client::RefreshPolicy;

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0050"),
        )
        .expect("migrate through 0050");
        conn.batch_execute(
            "INSERT INTO clients (client_id, name, kind, redirect_uris, allowed_scopes, \
             allowed_grant_types, registered_at) \
             VALUES ('seeded-later', 'Seeded later', 'public', '[]', '[]', '[]', \
                     '2026-11-01 00:00:00+00:00')",
        )
        .expect("a row naming only its registration columns");

        let (_name, _kind, _secret_hash, refresh_policy) =
            seeded_client_columns(&mut conn, "seeded-later").expect("the row reads back");
        assert_eq!(
            refresh_policy,
            RefreshPolicy {
                idle_ttl: Some(Duration::hours(2)),
                max_ttl: None,
                ends_with_browser_session: true,
            }
        );
    }

    /// An install already at `0049` gives every client a refresh policy when
    /// `0050` runs: the ticket's table for the first-party clients the
    /// migrations seeded, the same policy boot-time seeding writes for the
    /// clients it owns (so an install where those rows already exist and a
    /// fresh one agree), and the trust-on-first-use defaults by scope for every
    /// other row. Reverting `0050` drops the columns.
    #[test]
    fn an_install_already_at_0049_gives_every_client_a_refresh_policy() {
        use std::collections::BTreeMap;

        use chrono::Duration;
        use diesel::connection::SimpleConnection as _;

        use crate::db::clients::clients;
        use crate::domain::client::RefreshPolicy;
        use crate::seeding::{
            BROWSER_SESSION_CLIENT_REFRESH_POLICY, FHIR_UI_REFRESH_POLICY, HOST_APP_REFRESH_POLICY,
        };

        /// The data apps' policy: a week unused, thirty days at most.
        const DATA_APP_REFRESH_POLICY: RefreshPolicy = RefreshPolicy {
            idle_ttl: Some(Duration::days(7)),
            max_ttl: Some(Duration::days(30)),
            ends_with_browser_session: false,
        };
        /// FHIR Sync for Pebble's: thirty days unused and a year at most.
        const FHIR_SYNC_PEBBLE_REFRESH_POLICY: RefreshPolicy = RefreshPolicy {
            idle_ttl: Some(Duration::days(30)),
            max_ttl: Some(Duration::days(365)),
            ends_with_browser_session: false,
        };

        /// `FHIR_UI_CLIENT_ID` in `wildflower-server-rust`, which seeds the row.
        const FHIR_UI: &str = "5ea43272eba5e825c50de39032f96bf0";
        // The clients boot-time seeding owns, keyed by id, with the policy it
        // inserts each one with, and the dev twins a debug build seeded.
        let seeded_at_boot = [
            (
                crate::WILDFLOWER_HOST_APP_CLIENT_ID,
                HOST_APP_REFRESH_POLICY,
            ),
            (
                crate::BROWSER_SESSION_CLIENT_ID,
                BROWSER_SESSION_CLIENT_REFRESH_POLICY,
            ),
            (FHIR_UI, FHIR_UI_REFRESH_POLICY),
            ("4be2ee91360733fdcb99b43a3822de5f", DATA_APP_REFRESH_POLICY),
            ("57268ff88aea38d6a22de56ae53e2c28", DATA_APP_REFRESH_POLICY),
            ("e7efc7c805f5f8f640bb3b3d48a2d7aa", DATA_APP_REFRESH_POLICY),
            ("07a31e58db3367afda5c6480e03ed993", DATA_APP_REFRESH_POLICY),
            ("8467e680a05f1e92e22864e923144e5a", DATA_APP_REFRESH_POLICY),
            ("f9866f7b1d0d8505dc65ef4f749664b5", DATA_APP_REFRESH_POLICY),
            (
                "61e195d6b08bab6bf2cedb1ef3831fa7",
                FHIR_SYNC_PEBBLE_REFRESH_POLICY,
            ),
        ];
        // Rows the Owner approved on first use, or left behind under a
        // legacy id, with the scopes they hold.
        let first_use = [
            ("owner-approved-admin", r#"["openid","wildflower/Grant.r"]"#),
            ("owner-approved-data", r#"["openid","patient/*.rs"]"#),
            ("wildflower-react", r#"["launch","wildflower/launch"]"#),
            ("wildflower-medication", r#"["launch","patient/*.read"]"#),
            ("look-alike", r#"["Wildflower/Grant.r","openid"]"#),
        ];

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0049"),
        )
        .expect("migrate to 0049");
        let row_ids = seeded_at_boot
            .iter()
            .map(|(client_id, _)| (*client_id, "[]"))
            .chain(first_use);
        for (client_id, allowed_scopes) in row_ids {
            conn.batch_execute(&format!(
                "INSERT INTO clients (client_id, name, kind, redirect_uris, allowed_scopes, \
                 allowed_grant_types, registered_at) \
                 VALUES ('{client_id}', '{client_id}', 'public', '[]', '{allowed_scopes}', \
                         '[]', '2026-10-01 00:00:00+00:00')"
            ))
            .expect("a client row at 0049");
        }

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0050"),
        )
        .expect("upgrade through 0050");
        let policies: BTreeMap<String, RefreshPolicy> = clients::table
            .select((clients::client_id, RefreshPolicy::as_select()))
            .load(&mut conn)
            .expect("every row reads back with a refresh policy")
            .into_iter()
            .collect();

        let policy = |idle_ttl, max_ttl, ends_with_browser_session| RefreshPolicy {
            idle_ttl,
            max_ttl,
            ends_with_browser_session,
        };
        let session_bound_two_hours = policy(Some(Duration::hours(2)), None, true);
        let first_use_data = policy(Some(Duration::days(1)), Some(Duration::days(7)), false);
        let expected: BTreeMap<String, RefreshPolicy> = [
            // Wildflower Authorization.
            (
                "7277e898bee8ac81ea44788236e619a5",
                policy(Some(Duration::minutes(30)), None, true),
            ),
            // The Launcher and Server Docs.
            ("03a513940b52f8c2649a5366d1a26d19", session_bound_two_hours),
            ("664a01e8614050cd82ffe90350b81413", session_bound_two_hours),
            // Medications, Plots, Strength, Importer, Synthetic Data, OHIF.
            ("9769f8b274370708d0d3ebb2e3e59b7c", DATA_APP_REFRESH_POLICY),
            ("474e103de61f9141c4b640d59bfa130e", DATA_APP_REFRESH_POLICY),
            ("bdf9fc5cb5a28c6683b49896b0ef8a75", DATA_APP_REFRESH_POLICY),
            ("165cd26573e5ac72378e6ad2d2198330", DATA_APP_REFRESH_POLICY),
            ("225ba6af034a3acec6be7ff8010df67f", DATA_APP_REFRESH_POLICY),
            ("941de68e6b59eb9dcc32df8ede89e636", DATA_APP_REFRESH_POLICY),
            // FHIR Sync for Pebble.
            (
                "6847df97d54c31936d54ca1b36b3bb09",
                FHIR_SYNC_PEBBLE_REFRESH_POLICY,
            ),
            // The SMART sample apps, trusted on first use with no
            // `wildflower/` scope.
            ("growth_chart", first_use_data),
            ("my_web_app", first_use_data),
            ("cc344727-6f90-496c-94fd-c7829aa9a51d", first_use_data),
            ("owner-approved-admin", session_bound_two_hours),
            ("owner-approved-data", first_use_data),
            ("wildflower-react", session_bound_two_hours),
            ("wildflower-medication", first_use_data),
            ("look-alike", first_use_data),
        ]
        .into_iter()
        .chain(seeded_at_boot)
        .map(|(client_id, policy)| (client_id.to_owned(), policy))
        .collect();
        assert_eq!(policies, expected);

        let migration_0050 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0050"))
            .expect("0050 is embedded");
        migration_0050.revert(&mut conn).expect("revert 0050");
        assert!(
            diesel::sql_query("SELECT refresh_ends_with_browser_session FROM clients")
                .execute(&mut conn)
                .is_err(),
            "the columns are gone"
        );
    }

    /// An install already at `0050` gains the Assistant's client when `0051`
    /// runs: a public client returning to the app's own origin, allowed
    /// exactly what the app asks for, with the data apps' refresh policy.
    /// Reverting `0051` removes it, with a refresh-token family issued to it.
    #[test]
    fn an_install_already_at_0050_gains_the_assistant_client() {
        use chrono::Duration;
        use diesel::connection::SimpleConnection as _;

        use crate::domain::client::{ClientKind, RefreshPolicy};

        const ASSISTANT: &str = "9883d102933b1561e343cae5fd9f26eb";
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0050"),
        )
        .expect("migrate to 0050");
        assert!(
            column_for_client(&mut conn, "client_id", ASSISTANT).is_empty(),
            "no migration through 0050 seeds the Assistant"
        );

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0051"),
        )
        .expect("upgrade through 0051");
        let (name, kind, secret_hash, refresh_policy) =
            seeded_client_columns(&mut conn, ASSISTANT).expect("0051 seeds the Assistant's client");
        assert_eq!(name, "Wildflower Assistant");
        assert_eq!(kind, ClientKind::Public);
        assert!(secret_hash.is_none());
        assert_eq!(
            allowed_scopes_of(&mut conn, ASSISTANT),
            r#"["launch","openid","fhirUser","system/*.cruds"]"#,
        );
        assert_eq!(
            column_for_client(&mut conn, "redirect_uris", ASSISTANT)[0].name,
            r#"["https://assistant.wildflowerhealth.io/"]"#,
        );
        assert_eq!(
            refresh_policy,
            RefreshPolicy {
                idle_ttl: Some(Duration::days(7)),
                max_ttl: Some(Duration::days(30)),
                ends_with_browser_session: false,
            }
        );

        conn.batch_execute(&format!(
            "INSERT INTO refresh_token_families (family_id, client_id, scopes, issued_at, expires_at) \
             VALUES ('assistant-family', '{ASSISTANT}', '[]', '2026-11-01', '2026-12-01'); \
             INSERT INTO refresh_tokens (token_hash, family_id, issued_at) \
             VALUES ('assistant-token', 'assistant-family', '2026-11-01')"
        ))
        .expect("a family issued to the Assistant");
        let migration_0051 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0051"))
            .expect("0051 is embedded");
        migration_0051.revert(&mut conn).expect("revert 0051");
        assert!(column_for_client(&mut conn, "client_id", ASSISTANT).is_empty());
        let families: Vec<Name> =
            diesel::sql_query("SELECT family_id AS name FROM refresh_token_families")
                .load(&mut conn)
                .expect("query refresh_token_families");
        assert!(families.is_empty(), "the Assistant's family goes with it");
    }

    /// An install already at `0051` gains the client of WatchLifts' settings
    /// page when `0052` runs: a public client returning to the page's own
    /// origin, allowed exactly what the page asks for, with the data apps'
    /// refresh policy. Reverting `0052` removes it, with a refresh-token
    /// family issued to it.
    #[test]
    fn an_install_already_at_0051_gains_the_watch_lifts_client() {
        use chrono::Duration;
        use diesel::connection::SimpleConnection as _;

        use crate::domain::client::{ClientKind, RefreshPolicy};

        const WATCH_LIFTS: &str = "41525769337d543d1206bfcca47f2e99";
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0051"),
        )
        .expect("migrate to 0051");
        assert!(
            column_for_client(&mut conn, "client_id", WATCH_LIFTS).is_empty(),
            "no migration through 0051 seeds WatchLifts"
        );

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0052"),
        )
        .expect("upgrade through 0052");
        let (name, kind, secret_hash, refresh_policy) =
            seeded_client_columns(&mut conn, WATCH_LIFTS)
                .expect("0052 seeds the WatchLifts client");
        assert_eq!(name, "WatchLifts");
        assert_eq!(kind, ClientKind::Public);
        assert!(secret_hash.is_none());
        assert_eq!(
            allowed_scopes_of(&mut conn, WATCH_LIFTS),
            r#"["openid","fhirUser","system/Patient.rs","system/PlanDefinition.rs","system/ServiceRequest.rs","system/Procedure.rs","system/Observation.rs"]"#,
        );
        assert_eq!(
            column_for_client(&mut conn, "redirect_uris", WATCH_LIFTS)[0].name,
            r#"["https://watch-lifts.wildflowerhealth.io/"]"#,
        );
        assert_eq!(
            refresh_policy,
            RefreshPolicy {
                idle_ttl: Some(Duration::days(7)),
                max_ttl: Some(Duration::days(30)),
                ends_with_browser_session: false,
            }
        );

        conn.batch_execute(&format!(
            "INSERT INTO refresh_token_families (family_id, client_id, scopes, issued_at, expires_at) \
             VALUES ('watch-lifts-family', '{WATCH_LIFTS}', '[]', '2026-12-01', '2026-12-31'); \
             INSERT INTO refresh_tokens (token_hash, family_id, issued_at) \
             VALUES ('watch-lifts-token', 'watch-lifts-family', '2026-12-01')"
        ))
        .expect("a family issued to WatchLifts");
        let migration_0052 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0052"))
            .expect("0052 is embedded");
        migration_0052.revert(&mut conn).expect("revert 0052");
        assert!(column_for_client(&mut conn, "client_id", WATCH_LIFTS).is_empty());
        let families: Vec<Name> =
            diesel::sql_query("SELECT family_id AS name FROM refresh_token_families")
                .load(&mut conn)
                .expect("query refresh_token_families");
        assert!(families.is_empty(), "the WatchLifts family goes with it");
    }

    /// An install already at `0052` lets WatchLifts' settings page write
    /// workouts when `0053` runs, and only that: patients and programs stay
    /// read-only. Reverting `0053` restores what `0052` left, and scopes
    /// changed since `0052` are left alone.
    #[test]
    fn an_install_already_at_0052_lets_watch_lifts_write_workouts() {
        use diesel::connection::SimpleConnection as _;

        const WATCH_LIFTS: &str = "41525769337d543d1206bfcca47f2e99";
        const READ_ONLY: &str = r#"["openid","fhirUser","system/Patient.rs","system/PlanDefinition.rs","system/ServiceRequest.rs","system/Procedure.rs","system/Observation.rs"]"#;
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0052"),
        )
        .expect("migrate to 0052");
        assert_eq!(allowed_scopes_of(&mut conn, WATCH_LIFTS), READ_ONLY);

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0053"),
        )
        .expect("upgrade through 0053");
        assert_eq!(
            allowed_scopes_of(&mut conn, WATCH_LIFTS),
            r#"["openid","fhirUser","system/Patient.rs","system/PlanDefinition.rs","system/ServiceRequest.crus","system/Procedure.crus","system/Observation.crus"]"#,
        );

        let migration_0053 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0053"))
            .expect("0053 is embedded");
        migration_0053.revert(&mut conn).expect("revert 0053");
        assert_eq!(allowed_scopes_of(&mut conn, WATCH_LIFTS), READ_ONLY);

        conn.batch_execute(&format!(
            "UPDATE clients SET allowed_scopes = '[\"openid\"]' WHERE client_id = '{WATCH_LIFTS}'"
        ))
        .expect("change the scopes by hand");
        migration_0053.run(&mut conn).expect("run 0053 again");
        assert_eq!(allowed_scopes_of(&mut conn, WATCH_LIFTS), r#"["openid"]"#);
    }

    /// An install already at `0053` gains Derivation's client when `0054`
    /// runs: a public client returning to the app's own origin, allowed
    /// exactly what the app asks for, with the data apps' refresh policy.
    /// Reverting `0054` removes it.
    #[test]
    fn an_install_already_at_0053_gains_the_derivation_client() {
        use chrono::Duration;

        use crate::domain::client::{ClientKind, RefreshPolicy};

        const DERIVATION: &str = "e21bfc2b2c812bad0a38c900e676f75f";
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0053"),
        )
        .expect("migrate to 0053");
        assert!(
            column_for_client(&mut conn, "client_id", DERIVATION).is_empty(),
            "no migration through 0053 seeds Derivation"
        );

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0054"),
        )
        .expect("upgrade through 0054");
        let (name, kind, secret_hash, refresh_policy) =
            seeded_client_columns(&mut conn, DERIVATION).expect("0054 seeds Derivation's client");
        assert_eq!(name, "Wildflower Derivation");
        assert_eq!(kind, ClientKind::Public);
        assert!(secret_hash.is_none());
        assert_eq!(
            allowed_scopes_of(&mut conn, DERIVATION),
            r#"["launch","openid","fhirUser","system/Device.crus","system/Observation.crus","system/Patient.rs","system/Provenance.crus"]"#,
        );
        assert_eq!(
            column_for_client(&mut conn, "redirect_uris", DERIVATION)[0].name,
            r#"["https://derivation.wildflowerhealth.io/"]"#,
        );
        assert_eq!(
            refresh_policy,
            RefreshPolicy {
                idle_ttl: Some(Duration::days(7)),
                max_ttl: Some(Duration::days(30)),
                ends_with_browser_session: false,
            }
        );

        let migration_0054 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0054"))
            .expect("0054 is embedded");
        migration_0054.revert(&mut conn).expect("revert 0054");
        assert!(column_for_client(&mut conn, "client_id", DERIVATION).is_empty());
    }

    /// An install already at `0056` loses the seeded client of each catalog
    /// app the Owner never acted on when `0057` runs, with what still named
    /// it, and keeps the others: one added from the catalog, one with a
    /// browser's or a device's grant, and one disabled. Clients no catalog
    /// entry registers stay.
    #[test]
    fn an_install_already_at_0056_keeps_only_the_seeded_clients_the_owner_acted_on() {
        use diesel::connection::SimpleConnection as _;

        const UNTOUCHED: &str = "474e103de61f9141c4b640d59bfa130e";
        const ADDED: &str = "9769f8b274370708d0d3ebb2e3e59b7c";
        const APPROVED_IN_A_BROWSER: &str = "bdf9fc5cb5a28c6683b49896b0ef8a75";
        const APPROVED_ON_A_DEVICE: &str = "6847df97d54c31936d54ca1b36b3bb09";
        const DISABLED: &str = "941de68e6b59eb9dcc32df8ede89e636";
        const WATCH_LIFTS: &str = "41525769337d543d1206bfcca47f2e99";

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0056"),
        )
        .expect("migrate to 0056");
        conn.batch_execute(&format!(
            "UPDATE clients SET software_id = 'medications-entry' WHERE client_id = '{ADDED}'; \
             UPDATE clients SET disabled_at = '2026-12-01 00:00:00+00:00' \
              WHERE client_id = '{DISABLED}'; \
             INSERT INTO authorization_code_grants \
             (id, client_id, scopes, granted_at, redirect_uri) \
             VALUES ('grant', '{APPROVED_IN_A_BROWSER}', '[]', '2026-12-01T00:00:00Z', \
                     'https://example/'); \
             INSERT INTO device_grants (id, client_id, scopes, granted_at, device_name) \
             VALUES ('watch', '{APPROVED_ON_A_DEVICE}', '[]', '2026-12-01T00:00:00Z', 'A watch'); \
             INSERT INTO launch_contexts (nonce, client_id, created_at, expires_at) \
             VALUES ('untouched', '{UNTOUCHED}', '2026-12-01 00:00:00+00:00', \
                     '2026-12-01 00:05:00+00:00'), \
                    ('added', '{ADDED}', '2026-12-01 00:00:00+00:00', \
                     '2026-12-01 00:05:00+00:00')"
        ))
        .expect("what the Owner did at 0056");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0057"),
        )
        .expect("upgrade through 0057");

        let names = |conn: &mut SqliteConnection, query: &str| -> Vec<String> {
            diesel::sql_query(query)
                .load::<Name>(conn)
                .expect("read the names")
                .into_iter()
                .map(|row| row.name)
                .collect()
        };
        let mut kept = vec![
            crate::LAUNCHER_CLIENT_ID,
            crate::AUTHORIZATION_APP_CLIENT_ID,
            "664a01e8614050cd82ffe90350b81413",
            WATCH_LIFTS,
            ADDED,
            APPROVED_IN_A_BROWSER,
            APPROVED_ON_A_DEVICE,
            DISABLED,
        ];
        kept.sort_unstable();
        assert_eq!(
            names(
                &mut conn,
                "SELECT client_id AS name FROM clients ORDER BY client_id"
            ),
            kept
        );
        assert_eq!(
            names(&mut conn, "SELECT nonce AS name FROM launch_contexts"),
            ["added"]
        );
    }

    /// An install already at `0060` keeps its grants when `0061` runs, each
    /// one's patient a limit of that patient, or of nobody where it named
    /// none, and reads them back by kind and through the `grants` view.
    /// Reverting `0061` restores the patient of a limit holding exactly one,
    /// and names nobody for a wider one.
    #[test]
    fn an_install_already_at_0060_turns_each_grant_s_patient_into_its_limit() {
        use diesel::connection::SimpleConnection as _;

        use crate::db::grant_store::SqliteGrantTx;
        use crate::domain::grant::{Grant, PatientLimit};
        use crate::domain::grant_store::GrantsTx as _;
        use crate::domain::test_fake::patients;

        /// A grant's id and its patient column, `NULL` read as `nobody`.
        #[derive(diesel::QueryableByName, Debug, PartialEq, Eq)]
        struct GrantPatient {
            /// The grant's id.
            #[diesel(sql_type = diesel::sql_types::Text)]
            id: String,
            /// Its patient, or `nobody`.
            #[diesel(sql_type = diesel::sql_types::Text)]
            patient: String,
        }

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0060"),
        )
        .expect("migrate to 0060");
        // A quote in an id, since the migration writes ids into JSON.
        conn.batch_execute(
            "INSERT INTO authorization_code_grants \
             (id, client_id, scopes, granted_at, patient, redirect_uri) \
             VALUES ('code-ada', 'app', '[\"patient/*.rs\"]', '2026-12-01 00:00:01+00:00', \
                     'ada', 'https://example/a'), \
                    ('code-nobody', 'app', '[\"openid\"]', '2026-12-01 00:00:02+00:00', \
                     NULL, 'https://example/b'); \
             INSERT INTO device_grants \
             (id, client_id, scopes, granted_at, patient, device_name) \
             VALUES ('device-quoted', 'app', '[\"patient/*.rs\"]', '2026-12-01 00:00:03+00:00', \
                     'gr\"ace', 'Watch'), \
                    ('device-nobody', 'app', '[\"system/*.rs\"]', '2026-12-01 00:00:04+00:00', \
                     NULL, 'Phone')",
        )
        .expect("grants at 0060");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0061"),
        )
        .expect("upgrade through 0061");

        let mut tx = SqliteGrantTx { conn: &mut conn };
        let upgraded: Vec<(String, Vec<String>, PatientLimit)> = tx
            .all_grants()
            .expect("read the grants")
            .into_iter()
            .map(|grant| match grant {
                Grant::AuthorizationCode(grant) => (grant.id, grant.scopes, grant.patient_limit),
                Grant::DeviceCode(grant) => (grant.id, grant.scopes, grant.patient_limit),
            })
            .collect();
        let scopes = |scope: &str| vec![scope.to_owned()];
        assert_eq!(
            upgraded,
            [
                (
                    "code-ada".to_owned(),
                    scopes("patient/*.rs"),
                    patients(&["ada"])
                ),
                (
                    "code-nobody".to_owned(),
                    scopes("openid"),
                    PatientLimit::nobody()
                ),
                (
                    "device-quoted".to_owned(),
                    scopes("patient/*.rs"),
                    patients(&["gr\"ace"])
                ),
                (
                    "device-nobody".to_owned(),
                    scopes("system/*.rs"),
                    PatientLimit::nobody()
                ),
            ]
        );
        for (redirect_uri, widened_limit) in [
            ("https://example/a", PatientLimit::Anyone),
            ("https://example/b", patients(&["ada", "grace"])),
        ] {
            let mut grant = tx
                .grant_by_client_and_redirect("app", &url::Url::parse(redirect_uri).unwrap())
                .expect("read the grant")
                .expect("present");
            grant.patient_limit = widened_limit;
            tx.update_authorization_code_grant(&grant)
                .expect("widen the grant");
        }

        let migration_0061 = MIGRATIONS
            .migrations()
            .expect("embedded migrations")
            .into_iter()
            .find(|migration| migration.name().version() == MigrationVersion::from("0061"))
            .expect("0061 is embedded");
        migration_0061.revert(&mut conn).expect("revert 0061");
        assert_eq!(
            diesel::sql_query(
                "SELECT id, coalesce(patient, 'nobody') AS patient FROM grants ORDER BY granted_at"
            )
            .load::<GrantPatient>(&mut conn)
            .expect("the view at 0060"),
            [
                ("code-ada", "nobody"),
                ("code-nobody", "nobody"),
                ("device-quoted", "gr\"ace"),
                ("device-nobody", "nobody"),
            ]
            .map(|(id, patient)| GrantPatient {
                id: id.to_owned(),
                patient: patient.to_owned(),
            })
        );
    }

    /// Running the migrations twice is a no-op the second time (the namespaced
    /// runner skips already-applied versions) and every expected table — plus
    /// the `grants` view — exists afterwards, so opening an existing database
    /// never re-drops or errors.
    #[test]
    fn migrations_are_idempotent_and_create_the_schema() {
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MIGRATIONS,
        )
        .expect("first run");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MIGRATIONS,
        )
        .expect("second run");
        let names: Vec<String> = diesel::sql_query(
            "SELECT name FROM sqlite_master WHERE type IN ('table', 'view') ORDER BY name",
        )
        .load::<Name>(&mut conn)
        .expect("list tables")
        .into_iter()
        .map(|n| n.name)
        .collect();
        for expected in [
            "authorization_code_grants",
            "authorization_codes",
            "clients",
            "code_authorization_requests",
            "device_grants",
            "grants",
            "browser_sessions",
            "launch_contexts",
            "refresh_token_families",
            "refresh_tokens",
            "session_shortfall_acknowledgements",
            "signing_keys",
            "user_code_requests",
        ] {
            assert!(names.iter().any(|n| n == expected), "missing {expected}");
        }
    }

    /// Migration `0001` is a destructive rebaseline: applied over a database
    /// carrying the retired rusqlite-migrated tables (simulated here by
    /// pre-creating an old-shape `grants` parent + child with a row in it),
    /// it drops them and recreates the final shape — no copy, no error.
    #[test]
    fn migration_rebaselines_over_the_old_rusqlite_tables() {
        use diesel::connection::SimpleConnection;

        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        conn.batch_execute(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE grants (
                 id TEXT PRIMARY KEY NOT NULL,
                 client_id TEXT NOT NULL,
                 scopes TEXT NOT NULL,
                 granted_at TEXT NOT NULL,
                 last_used_at TEXT,
                 patient TEXT,
                 grant_type TEXT NOT NULL
             );
             CREATE TABLE authorization_code_grants (
                 id TEXT PRIMARY KEY NOT NULL REFERENCES grants(id) ON DELETE CASCADE,
                 client_id TEXT NOT NULL,
                 redirect_uri TEXT NOT NULL
             );
             INSERT INTO grants VALUES
                 ('g1', 'c1', '[]', '2024-01-01 00:00:00+00:00', NULL, NULL,
                  'authorization_code');
             INSERT INTO authorization_code_grants VALUES
                 ('g1', 'c1', 'https://example.com/cb');",
        )
        .expect("simulate the old schema");

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MIGRATIONS,
        )
        .expect("rebaseline");

        // The old parent's row is gone (destructive) and `grants` is now the
        // UNION ALL view over the two rebuilt concrete tables.
        let grants: Vec<Name> = diesel::sql_query("SELECT id AS name FROM grants")
            .load(&mut conn)
            .expect("grants view is queryable");
        assert!(grants.is_empty(), "the rebaseline copies no data");
        let kind: Vec<Name> =
            diesel::sql_query("SELECT type AS name FROM sqlite_master WHERE name = 'grants'")
                .load(&mut conn)
                .expect("sqlite_master");
        assert_eq!(kind.len(), 1);
        assert_eq!(kind[0].name, "view");
    }

    /// The in-memory constructor produces an independent, migrated store per
    /// call — the isolation every store test relies on.
    #[test]
    fn open_in_memory_stores_are_independent() {
        let a = SqliteGrantStore::open_in_memory().expect("store a");
        let b = SqliteGrantStore::open_in_memory().expect("store b");
        let key = crate::domain::signing_key::SigningKey::generate().expect("generate key");
        a.write(|tx| tx.insert_signing_key(&key))
            .expect("insert into a");
        assert_eq!(a.read(|tx| tx.all_signing_keys()).expect("read a").len(), 1);
        assert_eq!(
            b.read(|tx| tx.all_signing_keys()).expect("read b").len(),
            0,
            "store b must not see store a's key",
        );
    }

    /// An install already at `0026` loses both Web Trace clients when it
    /// upgrades, with every grant and refresh token they hold, under the
    /// foreign key `refresh_tokens` keeps on its family.
    #[test]
    fn an_install_already_at_0026_loses_the_web_trace_clients() {
        let mut conn = SqliteConnection::establish(":memory:").expect("open in-memory");
        diesel::sql_query("PRAGMA foreign_keys = ON")
            .execute(&mut conn)
            .expect("enforce foreign keys, as the pool does");
        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0026"),
        )
        .expect("migrate to 0026");
        for statement in [
            "INSERT INTO clients \
             (client_id, name, kind, redirect_uris, allowed_scopes, allowed_grant_types, \
              secret_hash, registered_at, disabled_at) \
             VALUES ('web-trace-app-dev', 'Web Trace (Dev)', 'public', \
                     '[\"http://localhost:5191/\"]', '[\"launch\"]', \
                     '[\"authorization_code\"]', NULL, '2024-01-01 00:00:00+00:00', NULL)",
            "INSERT INTO refresh_token_families \
             (family_id, client_id, scopes, issued_at, expires_at) \
             VALUES ('web-trace-family', 'web-trace-app', '[]', '2024-01-01', '2099-01-01')",
            "INSERT INTO refresh_token_families \
             (family_id, client_id, scopes, issued_at, expires_at) \
             VALUES ('importer-family', 'importer-app', '[]', '2024-01-01', '2099-01-01')",
            "INSERT INTO refresh_tokens (token_hash, family_id, issued_at) \
             VALUES ('web-trace-token', 'web-trace-family', '2024-01-01')",
            "INSERT INTO refresh_tokens (token_hash, family_id, issued_at) \
             VALUES ('importer-token', 'importer-family', '2024-01-01')",
        ] {
            diesel::sql_query(statement)
                .execute(&mut conn)
                .expect("plant a 0026 row");
        }

        wildflowerhealthio_persistence::run_diesel_migrations(
            &mut conn,
            MIGRATION_NAMESPACE,
            MigrationsThrough("0027"),
        )
        .expect("upgrade through 0027");

        for client_id in ["web-trace-app", "web-trace-app-dev"] {
            assert!(column_for_client(&mut conn, "client_id", client_id).is_empty());
        }
        assert_eq!(
            column_for_client(&mut conn, "client_id", "importer-app").len(),
            1
        );
        let token_hashes: Vec<Name> =
            diesel::sql_query("SELECT token_hash AS name FROM refresh_tokens ORDER BY token_hash")
                .load(&mut conn)
                .expect("query refresh_tokens");
        let token_hashes: Vec<&str> = token_hashes.iter().map(|row| row.name.as_str()).collect();
        assert_eq!(
            token_hashes,
            ["importer-token"],
            "another client's tokens stay"
        );
    }
}
