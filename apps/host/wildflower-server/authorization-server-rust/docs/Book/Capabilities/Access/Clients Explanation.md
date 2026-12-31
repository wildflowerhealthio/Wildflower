# Clients

{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs}}

The Owner's "Trusted apps" list is every registered [client](<../../Domain/Client Explanation.md>), with a switch to disable each. **A disabled app gets nothing**: `/oauth/authorize` and `/oauth/token` refuse it, and its waiting code requests are neither shown nor approved. Disabling writes one column, `disabled_at`, so re-enabling brings the app back exactly as it was registered. The Owner can also change how long an app stays signed in: its [refresh policy](<../../Domain/Client Explanation.md#item-RefreshPolicy>), which its refresh families pick up on their next refresh. Disabling, re-enabling and changing the policy all edit the row in place, so all take `wildflower/Client.u`.

The [essential clients](<../../Domain/Client Explanation.md#item-is_essential_client>), the host app's, the browser-session client, the Launcher's and the Authorization app's, are how the Owner gets in, so **an essential app can't be disabled**, and the list offers no switch for it. Re-enabling one is allowed, so an essential app disabled by hand in the database can still be recovered.

The launcher adds and removes apps through the registration endpoint (RFC 7591 and 7592). **Registering creates a client, or names one whose registration already covers what is presented; it never changes a registration.** A `client_id` no row holds becomes a client trusted on first use, the same row an Owner's first approval would write. For a `client_id` already registered, a registration within the row's only fills its blanks, an empty `software_id` and a name still equal to the `client_id`; one stepping outside it, or naming another `software_id`, is refused. **Deleting a client ends everything it holds**: its grants, its authorization codes, its code, device and session-widening requests whatever their state, the launch contexts bound to it, its refresh-token families, its live access tokens (its revocation epoch, moved to now before and again after the write), and its row. So a client registered again under the same id inherits nothing, a disable included. The id itself isn't barred: a later request under it at `/oauth/authorize` reaches the Owner as a new app's, as any id with no row does. Registering takes `wildflower/Client.c`, reading one client `wildflower/Client.r` and deleting `wildflower/Client.d`. **A client the server defines is never registered over or deleted**, only read, **nor is one the host ensures** (the Launcher's and the Authorization app's, refused by id whether or not a row holds it), and **no caller deletes its own client**. The list marks each client the server keeps that way with why ([`KeptClient`](<../../Domain/Client Explanation.md#item-KeptClient>)), so the launcher can tell before an add or a remove is refused.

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

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientView::from}}

### `ClientsReader`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsReader}}

#### `new`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsReader::new}}

#### `list`

The test names the essential and the host-ensured apps by the [crate's own ids](<../Test Fixtures Explanation.md#clients>).

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsReader::list tests="tests::list_flags_the_essential_and_the_kept_clients"}}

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

### `RegistrationOutcome`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs RegistrationOutcome}}

### `ClientsRegistrar`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsRegistrar}}

#### `new`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsRegistrar::new}}

#### `register`

What counts as within a registration, and which blanks are filled, is [`ClientRegistration`](<../../Domain/Client Explanation.md#item-ClientRegistration>)'s to say. **A `software_id` is held by one client at most**, checked in the write scope the client is inserted or filled in, because the FHIR server's `$set-context` launches the one client registered under it.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsRegistrar::register tests="tests::register_creates_a_client_no_row_holds tests::register_within_a_stored_registration_fills_only_its_blanks tests::register_refuses_a_wider_registration_another_software_id_and_a_server_defined_client tests::register_refuses_a_software_id_another_client_holds tests::register_refuses_a_host_ensured_client"}}

### `ClientsDeleter`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsDeleter}}

#### `new`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsDeleter::new}}

#### `delete`

The tests build the deleter with [`deleter_over`](#item-tests--deleter_over), recording its epoch bumps and republishes. A delete whose last bump fails can be sent again: an id with no row is bumped before it is refused.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsDeleter::delete tests="tests::delete_ends_everything_the_client_holds tests::deleting_again_lands_a_second_bump_that_failed tests::delete_refuses_the_callers_own_a_server_defined_or_an_unknown_client tests::delete_refuses_a_host_ensured_client"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsDeleter::revoke_live_access_tokens}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs client_not_found}}
