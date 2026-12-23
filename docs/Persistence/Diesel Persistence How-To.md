# Diesel Persistence How-To

How to build a diesel-backed SQLite store for a Rust slice: mapping columns
diesel won't map on its own, pooling an in-memory database for tests, embedding
and namespacing migrations, and — only when a slice needs it — adding a
transaction seam so multi-statement logic stays in the pure domain.

This is the recipe side. For the cross-slice picture — why the host builds one
pool over one file, the WAL/single-writer trade-off, and how namespaced
migrations fit together — read the [Shared Diesel Pool
Explanation](./Shared%20Diesel%20Pool%20Explanation.md) first. The pool and
migration primitives live in `persistence-rust`
(`open_pool` / `open_in_memory_pool` / `DieselPool` in
`persistence-rust/src/diesel_pool.rs`, `run_diesel_migrations` in
`persistence-rust/src/namespaced_migrations.rs`); `apps` and
`authorization-server` are the worked examples.

## Which diesel

The workspace pins `diesel = { version = "~2.3.11", features = ["sqlite",
"returning_clauses_for_sqlite_3_35", "r2d2"] }` (root `Cargo.toml`). Even though
diesel 2.3 ships native SQLite `Json` support, the convention here maps JSON
columns through a `Text` newtype (below) rather than the native type — the stored
representation is compact JSON in a STRICT `TEXT` column, and a slice opts into
the shared mapping through a feature rather than every slice re-deriving it. The
`chrono` feature is enabled per-slice (only `authorization-server` needs it today).

## JSON columns: map a `serde_json::Value` through a `Text` newtype

Store a `serde_json::Value` field with the shared
`wildflowerhealthio_shared_structures::json_text::JsonText` newtype
(`shared-structures-rust/src/json_text.rs`, behind the `diesel-json-text`
feature). It is a `#[derive(AsExpression, FromSqlRow)] #[diesel(sql_type =
Text)]` newtype with hand-written `ToSql`/`FromSql<Text, Sqlite>`: writes emit
compact JSON via `to_string()`, reads `serde_json::from_str` the stored TEXT
(corrupt TEXT surfaces as a diesel deserialization error, never a panic).

Enable it on the slice's dependency and plug it in on the plain field:

```toml
# <slice>-rust/Cargo.toml
shared-structures-rust = { path = "...", features = ["diesel-json-text"] }
```

```rust
// The field stays a plain serde_json::Value; the newtype only rides the wire
// to/from the TEXT column.
#[diesel(serialize_as = JsonText, deserialize_as = JsonText)]
pub config: serde_json::Value,
```

Two gotchas that bite every `serialize_as` field:

- **`serialize_as` converts via `Into`, which consumes the value**, so diesel
  generates no borrowed `Insertable` impl for the row struct — `.values(&model)`
  won't compile; pass an owned value — `.values(model.clone())`, or the owned
  `AppRegistration` `apps-rust/src/db/apps_store.rs`'s `insert_app` builds for
  its `AppUrlColumn` field.
- **The newtype must be `pub`** (E0446): it appears in the public
  `Queryable`/`Insertable` impls the row type's derives generate, so it must be
  at least as visible as the row type.

Note the unrelated `wildflowerhealthio_persistence::JsonColumn<T>`
(`persistence-rust/src/json_column.rs`) is the **rusqlite** JSON newtype for the
pre-diesel stores — not this pattern. Don't reach for it in a diesel slice.

## Typed inner columns (Vec, Url, enum)

The same `sql_type = Text` newtype shape extends to any typed inner —
`Vec<String>`, `Url`, a domain enum — for **non-`Option`** fields.
`authorization-server-rust/src/db/shared.rs` generates these with two macros so a
`db/<concern>.rs` gets a mapping after one `use`:

- `json_text_column!(Name, Inner)` — binds `Inner` as compact JSON in a TEXT
  column (e.g. `JsonStrings(Vec<String>)`).
- `text_enum_column!(Enum)` — binds a strum-stringified domain enum straight
  through (the enum carries the `AsExpression`/`FromSqlRow` derives on its
  `domain` definition; the macro adds only `FromSql`/`ToSql`). Used for
  `FlowType`, `RequestStatus`.

`UrlText(Url)` (also in `db/shared.rs`) is the hand-written equivalent for a
`Url` inner. As with `JsonText`, reads re-parse, so an out-of-domain stored
value is a deserialization error rather than a panic.

## Nullable fields whose inner is foreign: mirror the table with a private row struct

`#[diesel(serialize_as = X, deserialize_as = X)]` works for a plain field but
**not** for a nullable one whose inner type is foreign. A field like
`Option<Url>` would need `impl From<Option<UrlText>> for Option<Url>` (and the
reverse), and `Option` is neither local nor `#[fundamental]`, so the orphan rule
rejects it.

Don't fight it per-field. Give that one table a **private** `#[derive(Queryable,
Selectable, Insertable)]` row struct in `db/` whose fields **are** the wrapper
types (`Option<UrlText>`, `Option<JsonStrings>` — the blanket `Option<T: ToSql /
FromSql>` impls cover `Nullable`), and convert to/from the domain type with
`From` at the query boundary. In the authorization server only the authorization requests need
this (`authorization-server-rust/src/db/authorization_requests/`, a private row
struct per table, `code_authorization_requests`, `user_code_requests` and
`session_widening_requests`, each
read into the flow's struct by `TryFrom` and written from it by `From`); every
other table maps its domain struct directly.

Two adjacent facts:

- **`chrono` maps timestamps natively on SQLite.** With diesel's `chrono`
  feature, `DateTime<Utc>` / `Option<DateTime<Utc>>` map to `TimestamptzSqlite`
  (text `%F %T%.f%:z`, whose lexicographic order stays chronological) with no
  wrapper. Enable the feature on the slice's diesel dep
  (`authorization-server-rust/Cargo.toml`).
- **`thiserror` claims a field literally named `source`** as the structured
  error source and requires it to `impl Error`. An error variant that wants a
  plain `source: String` (context string, not a nested error) must hand-write
  `Display`/`Error` instead of `#[derive(thiserror::Error)]` — see
  `authorization-server-rust/src/domain/authorization_server_error.rs`'s `Infrastructure` variant.

## Pool an in-memory database for tests

A plain r2d2 pool over `:memory:` gives every pooled connection its **own**
private database, so a migration on one checkout is invisible to the next — tests
that pass on a single connection break the moment the store checks out a second.

Use `wildflowerhealthio_persistence::open_in_memory_pool()` (public, non-test —
`persistence-rust/src/diesel_pool.rs`). It builds the pool over a shared-cache
URI `file:<unique>?mode=memory&cache=shared` (unique per pool via an
`AtomicU64`, so tests stay isolated) and relies on r2d2's default `min_idle ==
max_size` to keep a connection **resident** — a shared-cache in-memory database
exists only while ≥1 connection to it is open, so the resident connection keeps
it alive for the pool's lifetime. Both openers apply `busy_timeout = 5000` (and
`foreign_keys = ON`) via a `PragmaCustomizer`.

Shared-cache mode locks per table and reports a conflict as `SQLITE_LOCKED` at
once, so `busy_timeout` never applies: two connections writing the same table
together fail. That bites a test with background writes (a `multi_thread`
runtime, `spawn_blocking`, startup sweeps overlapping the test's own queries),
and a failing background write is often only logged, so the test times out far
from the cause. Give such a test a file-backed pool, where overlapping access
waits as it does in the app.

For an on-disk pool test, prefer a `tempfile::tempdir()` path over `:memory:` so
the cross-connection round-trip actually exercises one shared file. To read a
pragma back in a test, query the table-valued pragma function with a
`QueryableByName` scalar:

```rust
// persistence-rust/src/diesel_pool.rs (applies_pragmas_on_acquire)
#[derive(QueryableByName)]
struct Scalar {
    #[diesel(sql_type = BigInt)]
    value: i64,
}
diesel::sql_query("SELECT timeout AS value FROM pragma_busy_timeout()")
    .get_result::<Scalar>(&mut conn)?;
```

## Embed and namespace migrations

Each slice embeds its own `migrations/` tree and applies it through
`wildflowerhealthio_persistence::run_diesel_migrations(conn, namespace, source)` under its own
namespace — **never** diesel's stock `run_pending_migrations`. The stock harness
bookkeeps applied versions in one un-namespaced `__diesel_schema_migrations`
keyed by version, and every slice starts at `0001_initial_schema`, so a second
diesel slice sharing the app database would see `0001` already applied and
**silently skip its own migration**. The namespaced runner tracks `(namespace,
version)` in `diesel_slice_migrations`, applying each migration and its
bookkeeping row in one transaction. Call it with a per-slice constant:

```rust
// apps-rust/src/db/apps_store.rs
wildflowerhealthio_persistence::run_diesel_migrations(&mut conn, MIGRATION_NAMESPACE, MIGRATIONS)
```

**A genuinely new table** uses plain `CREATE TABLE` in its `0001` (request
log's `logged_requests`). **A table that predates the diesel move** — one the retired
rusqlite `run_migrations` runner already created on shipped databases — must use
**idempotent DDL** (`CREATE TABLE IF NOT EXISTS` + `INSERT OR IGNORE` for a
seeded singleton) so `0001` is a no-op on an upgraded database while still
creating the table on a fresh one. The
[Shared Diesel Pool Explanation](./Shared%20Diesel%20Pool%20Explanation.md#migrations-are-namespaced-per-slice)
covers why both bookkeepers coexist; `persistence-rust/src/namespaced_migrations.rs`
carries the full rationale and a regression test running two same-version fixture
trees under different namespaces.

## Add a transaction seam only when compound operations need one

A CRUD-only store needs **no** transaction seam — each query checks out a
connection and autocommits. Reach for a seam only when a slice has
multi-statement operations that must be atomic (read-merge-write, delete-both-
then-expire, a three-state consume) and you don't want that business logic
trapped inside the SQLite adapter and re-implemented in the in-memory fake.

The authorization server is the worked example
(`authorization-server-rust/src/domain/grant_store/`). Split the port into:

- **One trait per table** (`ClientsTx`, `AuthorizationRequestsTx`, …, one
  file each), of single-statement primitives taking `&mut self`, bundled as
  **`GrantTx`** (a supertrait with a blanket impl). The SQLite adapter
  implements each on `SqliteGrantTx` in that table's `db/` file.
- **`GrantStore`** — a seam with a GAT `type Tx<'a>: GrantTx` and exactly two
  scopes: `read` (autocommit, for an operation that only reads) and `write`
  (`BEGIN IMMEDIATE`, for one that writes), each taking
  `impl FnOnce(&mut Self::Tx<'_>) -> Result<T, E>` for any
  `E: From<AuthorizationServerError>` (`store.rs`).

Every capability method opens exactly one scope at its top and runs its flow
inside it. The exceptions touch another store that shares the database file
(the token revocation store): reading or writing it under our write lock could
stall both connections, so such a method does that part between a `read`
scope and its `write` scope, and the write scope re-checks what may have
changed meanwhile. The flows, proofs and writers beneath take `&mut impl GrantTx`,
never the store, so their logic runs against the fast in-memory fake as well
as SQLite. Load-bearing details:

- **Pass closures, not fn-item paths.** The elided `&mut Self::Tx<'_>` bound is
  higher-ranked (`for<'a>`), so `|tx| tx.foo()` unifies where a bare
  `ClientsTx::foo` does not.
- **Anything that writes uses the write scope.** `BEGIN IMMEDIATE` takes the
  write lock before the first read, so a read-merge-write (a scope-union grant
  upsert) can't lose a concurrent writer's union, and an upgrade from a read
  snapshot can't fail with a busy-snapshot error no busy timeout retries.
- **Side effects follow the commit.** Republishing state another connection
  reads and writes to another store happen after the scope closes, on the
  outcome the scope returned: inside it, another pooled connection would still
  see the rows as they stood before. Pure computation over what the scope read
  (signing a token with the loaded key) is not a side effect: it runs inside
  the scope, so its failure rolls the scope back.
- **A refusal that must keep its writes is an outcome, not an `Err`.** An
  `Err` rolls the scope back; a spent code or a stamped poll is returned as an
  `Ok` refusal (a nested `Result`) and mapped to the error after the commit.
- **diesel's transaction runner requires `E: From<diesel::result::Error>`**
  (BEGIN/COMMIT can fail even when the closure maps its own query errors), so
  the adapter wraps the closure's error and diesel's in a private enum and
  converts a BEGIN/COMMIT failure into the closure's `E` through
  `AuthorizationServerError` (`db/grant_store.rs`).
- **The concrete `Tx` type is public interface.** `type Tx<'a>` on a `pub` trait
  makes the SQLite adapter's `SqliteGrantTx` a public type (E0446) — it must
  be `pub`.
- **The fake rolls back by snapshotting** its maps before a `write` scope and
  restoring on `Err` (`domain/test_fake/`). It can't model real lock
  contention, so concurrency tests (lost-update, guarded-update) stay
  SQLite-backed while the orchestration/merge logic gains fast fake coverage.

## See also

- [Shared Diesel Pool Explanation](./Shared%20Diesel%20Pool%20Explanation.md) —
  the one-pool-per-file picture, the write-contention trade-off, and the
  per-slice migration namespacing this how-to's recipes plug into.
- [OpenAPI Spec Drift How-To](../Effect/OpenAPI%20Spec%20Drift%20How-To.md) —
  when a stored JSON column is also served on the wire, spec its field
  `#[schema(value_type = Value)]`.
- `persistence-rust/src/diesel_pool.rs` and
  `persistence-rust/src/namespaced_migrations.rs` — the pool and migration
  primitives, with their rationale in doc comments.
