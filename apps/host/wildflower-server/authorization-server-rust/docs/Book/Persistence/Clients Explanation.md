# Clients

{{#covers apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs}}

The `clients` table holds every app's [registration](<../Domain/Client Explanation.md>): one row per `client_id`, read back as a [`Client`](<../Domain/Client Explanation.md#item-Client>), which maps onto the row one field to one column of the same name. **The row is the registration.** Every check at `/oauth/authorize` and `/oauth/token` reads it, the Owner's approvals of an app trusted on first use write it, and boot-time [seeding](<../Assembly/Seeding Explanation.md>) rewrites the server's own clients on every boot. The row also holds the app's [refresh policy](<../Domain/Client Explanation.md#item-RefreshPolicy>), embedded in `Client` as its own struct over three columns, which only an insert and the Owner's edit write. The primary key is `client_id`, so an app has at most one registration, and every lookup goes through that key.

The three list columns hold compact JSON text: `allowed_scopes` through the shared `JsonStrings`, and `redirect_uris` and `allowed_grant_types` through two mappings only the client binds, `JsonUrls` and `JsonAllowedGrantTypes`. `kind` and `registration_source` are stored as their wire strings, and `software_id` is nullable text, as are `initiate_login_uri` and `logo_uri`, through `OptionalUrl`: each is `NULL` for a client whose registration gave none. The policy's two limits are nullable whole seconds, through `OptionalSeconds`, `NULL` for no limit. The tests draw clients from [`arb_client`](<Test Fixtures Explanation.md#item-tests--arb_client>), with policies from [`arb_refresh_policy`](<Test Fixtures Explanation.md#item-tests--arb_refresh_policy>).

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs OptionalSeconds}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs OptionalUrl}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs tests::stored_columns_reject_corrupt_values}}

## `db::clients`

### `impl ClientsTx for SqliteGrantTx`

The port is [`ClientsTx`](<../Grant Store/Clients Explanation.md#item-ClientsTx>).

#### `client_by_id`

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs SqliteGrantTx::client_by_id tests="tests::upsert_and_fetch_round_trip"}}

#### `client_ids_with_software_id`

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs SqliteGrantTx::client_ids_with_software_id tests="tests::client_ids_with_software_id_are_the_client_registered_with_it"}}

#### `is_client_disabled`

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs SqliteGrantTx::is_client_disabled}}

#### `upsert_client`

**An app keeps the time it was first registered, a disabled app stays disabled, and what it was registered with (its `software_id`, launch address and logo) and the Owner's refresh policy stand**, whoever writes its registration again: an approval that widens a disabled app's registration doesn't re-enable it, and a boot doesn't undo the Owner's limits.

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs SqliteGrantTx::upsert_client tests="tests::upsert_updates_registration_but_preserves_registered_at_disable_and_refresh_policy"}}

#### `insert_client`

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs SqliteGrantTx::insert_client tests="tests::insert_client_round_trips_and_refuses_a_taken_id"}}

#### `set_client_description`

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs SqliteGrantTx::set_client_description tests="tests::set_description_then_delete"}}

#### `delete_client`

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs SqliteGrantTx::delete_client}}

#### `list_clients`

A fresh store isn't empty, as the migrations seed the first-party clients, so the properties run against what they upsert themselves ([`seeded_client_ids`](<Test Fixtures Explanation.md#item-tests--seeded_client_ids>)).

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs SqliteGrantTx::list_clients tests="tests::list_clients_returns_every_row_sorted_by_id"}}

#### `set_client_disabled`

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs SqliteGrantTx::set_client_disabled tests="tests::set_client_disabled_round_trips_only_the_stamp tests::set_client_disabled_on_an_unknown_id_is_a_miss"}}

#### `set_client_refresh_policy`

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs SqliteGrantTx::set_client_refresh_policy tests="tests::set_client_refresh_policy_writes_only_the_policy"}}

## The seeded clients

The Launcher's, Wildflower Authorization's, the App Catalog's, Server Docs' and WatchLifts' clients start as rows SQL migrations insert; an app a public catalog lists has none until the Owner adds or approves it. **These tests are the guard that the hand-written SQL decodes as a `Client`.** Several also pin a row to the app it registers, read from that app's own source, so the row and the scopes the app asks for can't drift apart unnoticed.

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs tests::migrations_seed_only_the_clients_no_public_catalog_lists}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs tests::migrations_seed_the_authorization_web_client_with_the_apps_own_scopes}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs tests::migrations_narrow_the_launcher_client_to_the_apps_own_scopes}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/db/clients.rs tests::migrations_seed_the_watch_lifts_client_with_the_page_s_own_scopes}}
