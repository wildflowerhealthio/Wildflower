# Seeding

{{#covers apps/host/wildflower-server/authorization-server-rust/src/seeding.rs}}

**Some rows must exist before anyone can ask for anything**: a key to sign tokens with, the server's own clients, and the clients of the Owner's way in from a browser. Seeding writes them at every boot, and is safe to run again. The signing key is inserted only when no key is active, and never rotated. The server's own clients are **upserted**: rewritten to match the code every boot, so their registrations follow the host's configuration and a store written by another build is corrected. The Launcher's and the Authorization app's clients are [ensured](<../Domain/Client Explanation.md#item-is_host_ensured_client>): **the host defines their registrations too**, for the launcher and Authorization app it is configured with, though between boots they are trusted on first use, so what the Owner approves for them (a preview's redirect) lasts until the next boot. An upsert keeps a row's registration time, any disable the Owner set, and its [refresh policy](<../Domain/Client Explanation.md#item-RefreshPolicy>): each client is inserted with its policy, and from then on only the Owner changes it. Migration `0050` gave the rows that already existed the same policies, and a test holds the two together.

**What every boot ensures is what the Owner can't be left without.** The App Catalog and Server Docs come with a server too, but the Owner may remove them, so a [migration](<../Persistence/SQLite Grant Store Explanation.md#item-MIGRATIONS>) sets them up instead: it runs once, so a removed one stays removed. No other app is seeded. Its client is created when the Owner adds the app, or approves its first sign-in.

## `seeding`

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs self}}

### `open_and_seed_store`

[`setup_authorization_server`](<Setup Explanation.md#item-setup_authorization_server>) calls it first, and the server doesn't start if it fails. A key is generated before the write scope opens, because generating an RSA key is slow.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs open_and_seed_store}}

#### `ensure_some_active_signing_key`

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ensure_some_active_signing_key}}

#### `ensure_essential_clients`

The host app's and the browser-session [clients](<Setup Explanation.md#the-servers-own-clients>) are server-defined, public, and have no redirect URIs. The browser-session client has no grant type: its tokens are minted only at `/oauth/sign-in` and by the pairing page's poll, and neither is an OAuth flow.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ensure_essential_clients tests="tests::seeds_the_host_app_s_client_with_the_configured_scopes tests::the_default_host_app_s_client_is_allowed_openid_only tests::seeds_the_browser_session_client_with_the_owner_s_scopes"}}

#### `ensure_fhir_ui_client`

**The FHIR server's web UI signs its users in here** with the authorization-code flow, so its client follows the server's origin.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ensure_fhir_ui_client tests="tests::seeds_the_fhir_ui_client_for_this_servers_origin tests::the_clients_seeding_rewrites_are_server_defined"}}

#### The Launcher's and the Authorization app's clients

**The Owner's way in from a browser is registered for the launcher and the Authorization app the host opens.** Seeding defines both with [`HostEnsuredApps::define_clients`](<../Domain/Client Explanation.md#item-HostEnsuredApps--define_clients>), the same definition a [reset of the server's apps](<../Domain/Access Reset Explanation.md>) sets them back to. These tests hold what boot does with it: inserting both where no row holds them, putting a stored row back to exactly the definition, and tightening a row's refresh policy when it gains its first `wildflower/` scope.

{{#code apps/host/wildflower-server/authorization-server-rust/src/seeding.rs tests::ensures_the_launcher_s_and_the_authorization_app_s_clients_where_no_row_holds_them}}

{{#code apps/host/wildflower-server/authorization-server-rust/src/seeding.rs tests::every_boot_defines_the_launcher_s_registration}}

{{#code apps/host/wildflower-server/authorization-server-rust/src/seeding.rs tests::ensuring_a_first_wildflower_scope_tightens_the_refresh_policy}}

#### The refresh policies seeding inserts

Migration `0050` seeds the same policies for these clients where their rows already exist; [`an_install_already_at_0049_gives_every_client_a_refresh_policy`](<../Persistence/SQLite Grant Store Explanation.md#item-tests--an_install_already_at_0049_gives_every_client_a_refresh_policy>) holds the two together.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs HOST_APP_REFRESH_POLICY tests="tests::seeding_inserts_each_owned_client_s_refresh_policy_and_keeps_the_owner_s"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs BROWSER_SESSION_CLIENT_REFRESH_POLICY}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs FHIR_UI_REFRESH_POLICY}}

The Launcher's and the Authorization app's policies are kept with their definitions: [`LAUNCHER_REFRESH_POLICY`](<../Domain/Client Explanation.md#item-LAUNCHER_REFRESH_POLICY>) and [`AUTHORIZATION_APP_REFRESH_POLICY`](<../Domain/Client Explanation.md#item-AUTHORIZATION_APP_REFRESH_POLICY>).
