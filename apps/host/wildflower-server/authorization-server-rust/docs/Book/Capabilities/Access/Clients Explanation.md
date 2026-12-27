# Clients

{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs}}

The Owner's "Trusted apps" list is every registered [client](<../../Domain/Client Explanation.md>), with a switch to disable each. **A disabled app gets nothing**: `/oauth/authorize` and `/oauth/token` refuse it, and its waiting code requests are neither shown nor approved. Disabling writes one column, `disabled_at`, so re-enabling brings the app back exactly as it was registered. The Owner can also change how long an app stays signed in: its [refresh policy](<../../Domain/Client Explanation.md#item-RefreshPolicy>), which its refresh families pick up on their next refresh. Disabling, re-enabling and changing the policy all edit the row in place, so all take `wildflower/Client.u`.

The two [essential clients](<../../Domain/Client Explanation.md#item-is_essential_client>) are how the Owner gets in, so **an essential app can't be disabled**, and the list offers no switch for it. Re-enabling one is allowed, so an essential app disabled by hand in the database can still be recovered.

The launcher adds and removes apps through the registration endpoint (RFC 7591 and 7592). **Registering creates a client, or names one that is already registered the same way; it never changes a registration.** A `client_id` no row holds becomes a client trusted on first use, the same row an Owner's first approval would write. A `client_id` already registered with the same redirect URIs, scopes and grant types only has its name and `software_id` filled in, and one registered any other way is refused. **Deleting a client ends everything it holds**: the cascade revoking a grant runs, over every grant the client holds, and then its row goes. Registering takes `wildflower/Client.c`, reading one client `wildflower/Client.r` and deleting `wildflower/Client.d`. **A client the server defines is never registered over or deleted**, only read.

## `domain::capabilities::access::clients`

### `clients_reader_scopes`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs clients_reader_scopes}}

### `clients_updater_scopes`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs clients_updater_scopes}}

### `clients_registrar_scopes`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs clients_registrar_scopes}}

### `clients_deleter_scopes`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs clients_deleter_scopes}}

### `ClientView`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientView}}

### `ClientsReader`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsReader}}

#### `new`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsReader::new}}

#### `list`

The test names the essential apps by the [crate's own ids](<../Test Fixtures Explanation.md#clients>).

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsReader::list tests="tests::list_flags_only_the_essential_clients"}}

#### `get`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsReader::get tests="tests::get_returns_the_row_or_client_not_found"}}

### `ClientsUpdater`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsUpdater}}

#### `new`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsUpdater::new}}

#### `set_disabled_at`

The tests disable and enable through the [updater fixtures](<../Test Fixtures Explanation.md#clients>), each disable stamped at a fixed second unless the test says otherwise. The property test runs any sequence of steps over two registered apps and one id never registered.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsUpdater::set_disabled_at tests="tests::disable_then_enable_stamps_and_clears_only_disabled_at tests::a_repeated_disable_keeps_the_first_timestamp tests::enabling_an_enabled_client_is_a_no_op tests::an_unknown_client_is_client_not_found_either_way tests::an_essential_client_cannot_be_disabled_but_can_be_enabled tests::disable_and_enable_match_the_model"}}

#### `set_refresh_policy`

An essential app's policy may be changed like any other's.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsUpdater::set_refresh_policy tests="tests::set_refresh_policy_replaces_only_the_policy"}}

### `ClientsRegistrar`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsRegistrar}}

#### `new`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsRegistrar::new}}

#### `register`

What counts as the same registration, and what is filled in, is [`ClientRegistration`](<../../Domain/Client Explanation.md#item-ClientRegistration>)'s to say.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsRegistrar::register tests="tests::register_creates_a_client_no_row_holds tests::register_over_the_same_registration_fills_in_only_names tests::register_refuses_another_registration_and_a_server_defined_client"}}

### `ClientsDeleter`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsDeleter}}

#### `new`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsDeleter::new}}

#### `delete`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsDeleter::delete tests="tests::delete_ends_everything_the_client_holds tests::delete_refuses_a_server_defined_or_unknown_client_before_any_write"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs client_not_found}}
