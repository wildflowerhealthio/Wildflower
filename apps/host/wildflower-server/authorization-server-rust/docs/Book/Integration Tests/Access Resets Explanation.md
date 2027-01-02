# Access Resets

{{#covers apps/host/wildflower-server/authorization-server-rust/tests/integration/access_resets.rs}}

An [access reset](<../Domain/Access Reset Explanation.md>) is the Owner starting the server's access over from the Wildflower Authorization app. These tests call `POST /authorization/resets` as the app does: with the app's own token, minted under the browser session of the Owner signed in on the server's device, holding the scopes the server's own row for the app allows, read from the store. So they also hold that those scopes are enough for a reset, as a unit test beside the [resetter](<../Capabilities/Access/Resets Explanation.md#item-access_resetter_scopes>) does for the list boot defines../Capabilities/Access/Resets Explanation.md#item-access_resetter_scopes>) holds the server's own list to the same. They hold what a reset keeps too: the caller's browser session, whose own token still works.

This file's own helpers are on the [Test Fixtures](<Test Fixtures Explanation.md#integrationaccess_resets>) page, with the shared ones.

## `integration::access_resets`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/access_resets.rs self}}

### `a_reset_refuses_every_old_token_and_asks_the_owner_again`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/access_resets.rs a_reset_refuses_every_old_token_and_asks_the_owner_again}}

Relies on [`AccessResetter::reset`](<../Capabilities/Access/Resets Explanation.md#item-AccessResetter--reset>).

### `resetting_the_apps_too_leaves_only_the_clients_the_server_keeps`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/access_resets.rs resetting_the_apps_too_leaves_only_the_clients_the_server_keeps}}

Relies on [`KeptClient`](<../Domain/Client Explanation.md#item-KeptClient>), which the list's `kept` says.

### `a_reset_needs_every_scope_its_parts_need`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/access_resets.rs a_reset_needs_every_scope_its_parts_need}}

### `a_reset_with_a_bad_body_is_refused_and_resets_nothing`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/access_resets.rs a_reset_with_a_bad_body_is_refused_and_resets_nothing}}

### `resetting_the_apps_refuses_a_removed_app_s_old_tokens`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/access_resets.rs resetting_the_apps_refuses_a_removed_app_s_old_tokens}}

### `a_reset_refuses_a_paired_device_s_old_tokens`

{{#item apps/host/wildflower-server/authorization-server-rust/tests/integration/access_resets.rs a_reset_refuses_a_paired_device_s_old_tokens}}
