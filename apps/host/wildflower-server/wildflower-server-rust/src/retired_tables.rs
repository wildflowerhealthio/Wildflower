//! [`drop_retired_tables`] — the migrations that drop, from the shared
//! database, the tables of slices that are gone. A slice migrates its own
//! tables under its own namespace; once its crate is deleted nothing else
//! would drop them, so the server that composed it does, continuing the
//! slice's namespace at its next version.

use anyhow::Context;
use diesel_migrations::{embed_migrations, EmbeddedMigrations};
use wildflowerhealthio_persistence::DieselPool;

/// The app registry's migration namespace.
const APPS_NAMESPACE: &str = "apps";

/// What follows the app registry's own migrations: dropping its table.
const APPS_MIGRATIONS: EmbeddedMigrations = embed_migrations!("migrations/apps");

/// Drop the retired slices' tables from the shared database, once.
///
/// # Errors
///
/// Returns an error if a connection can't be checked out of `pool` or a
/// migration fails.
pub(crate) fn drop_retired_tables(pool: &DieselPool) -> anyhow::Result<()> {
    let mut conn = pool
        .get()
        .context("failed to check out a connection to drop the retired tables")?;
    wildflowerhealthio_persistence::run_diesel_migrations(
        &mut conn,
        APPS_NAMESPACE,
        APPS_MIGRATIONS,
    )
    .context("failed to drop the app registry's table")
}

#[cfg(test)]
mod tests {
    use diesel::connection::SimpleConnection as _;
    use diesel::sql_types::BigInt;
    use diesel::{QueryableByName, RunQueryDsl as _};

    use super::*;

    #[derive(QueryableByName)]
    struct Count {
        #[diesel(sql_type = BigInt)]
        count: i64,
    }

    /// How many tables named `app_registrations` the database holds.
    fn app_registrations_tables(pool: &DieselPool) -> i64 {
        diesel::sql_query(
            "SELECT COUNT(*) AS count FROM sqlite_master \
             WHERE type = 'table' AND name = 'app_registrations'",
        )
        .get_result::<Count>(&mut pool.get().expect("a connection"))
        .expect("count the tables")
        .count
    }

    /// A database the registry wrote loses its table, and one it never wrote
    /// starts all the same, on this boot and the next.
    #[test]
    fn the_app_registry_s_table_is_dropped_where_there_is_one() {
        let upgraded =
            wildflowerhealthio_persistence::open_in_memory_pool().expect("open in-memory pool");
        upgraded
            .get()
            .expect("a connection")
            .batch_execute(
                "CREATE TABLE app_registrations (id TEXT PRIMARY KEY NOT NULL); \
                 INSERT INTO app_registrations (id) VALUES ('medications');",
            )
            .expect("the registry's table");
        assert_eq!(app_registrations_tables(&upgraded), 1);
        let fresh =
            wildflowerhealthio_persistence::open_in_memory_pool().expect("open in-memory pool");

        for pool in [&upgraded, &fresh] {
            drop_retired_tables(pool).expect("first boot");
            drop_retired_tables(pool).expect("next boot");
            assert_eq!(app_registrations_tables(pool), 0);
        }
    }
}
