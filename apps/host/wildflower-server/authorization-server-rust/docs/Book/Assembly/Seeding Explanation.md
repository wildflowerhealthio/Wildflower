# Seeding

{{#covers apps/host/wildflower-server/authorization-server-rust/src/seeding.rs}}

**Some rows must exist before anyone can ask for anything**: a key to sign tokens with, the server's own clients, and the clients of the Owner's way in from a browser. Seeding writes them at every boot, and is safe to run again. The signing key is inserted only when no key is active, and never rotated. The server's own clients are **upserted**: rewritten to match the code every boot, so their registrations follow the host's configuration and a store written by another build is corrected. The Launcher's and the Authorization app's clients are [ensured](<../Domain/Client Explanation.md#item-is_host_ensured_client>) instead: **inserted when missing, and otherwise widened to cover the launcher and Authorization app the host is configured with, never narrowed**, so what the Owner approved since, a preview's redirect or a launcher configured before, stays. An upsert keeps a row's registration time, any disable the Owner set, and its [refresh policy](<../Domain/Client Explanation.md#item-RefreshPolicy>): each client is inserted with its policy, and from then on only the Owner changes it. Migration `0050` gave the rows that already existed the same policies, and a test holds the two together.

The bundled SMART sample apps' clients are static, so a migration seeds them instead (`0003_seed_sample_clients`). Seeding in code is kept for what depends on the running host: the configured scopes and origin, and a freshly generated key.

A debug build also seeds a client for each first-party app's local dev server. Release builds contain no code that could write them.

## `seeding`

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs self}}

### `open_and_seed_store`

[`setup_authorization_server`](<Setup Explanation.md#item-setup_authorization_server>) calls it first, and the server doesn't start if it fails. A key is generated before the write scope opens, because generating an RSA key is slow.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs open_and_seed_store}}

#### `ensure_some_active_signing_key`

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ensure_some_active_signing_key}}

#### `ensure_essential_clients`

The two [essential clients](<Setup Explanation.md#the-servers-own-clients>) are server-defined, public, and have no redirect URIs. The browser-session client has no grant type: its tokens are minted only at `/oauth/sign-in` and by the pairing page's poll, and neither is an OAuth flow.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ensure_essential_clients tests="tests::seeds_the_host_app_s_client_with_the_configured_scopes tests::the_default_host_app_s_client_is_allowed_openid_only tests::seeds_the_browser_session_client_with_the_owner_s_scopes"}}

#### `ensure_fhir_ui_client`

**The FHIR server's web UI signs its users in here** with the authorization-code flow, so its client follows the server's origin.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ensure_fhir_ui_client tests="tests::seeds_the_fhir_ui_client_for_this_servers_origin tests::the_clients_seeding_rewrites_are_server_defined"}}

#### `ensure_launcher_client`

**The Owner's way in from a browser is registered for the launcher the host opens.** The launcher returns from its sign-in to its own root, the folder it is served from, so the redirect is the configured URL's folder, without its query. The client id and scopes are the launcher's own, which a test reads out of its `src/sign-in.ts`.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ensure_launcher_client tests="tests::ensures_the_launcher_s_and_the_authorization_app_s_clients_where_no_row_holds_them tests::the_ensured_clients_are_the_ones_the_apps_sign_in_as"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs LAUNCHER_SCOPES}}

#### `ensure_authorization_app_client`

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ensure_authorization_app_client}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs AUTHORIZATION_APP_SCOPES}}

#### `ensure_registration_covers`

**A boot adds to these rows and never takes from them.** A host configured with another launcher adds that launcher's root and leaves the first, as an ordinary redirect of the same client: the client id is compiled into the app, so every copy of the launcher signs in as it. Nothing is deleted at boot.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ensure_registration_covers tests="tests::ensuring_the_launcher_s_client_only_widens_the_row tests::ensuring_a_first_wildflower_scope_tightens_the_refresh_policy"}}

#### The refresh policies seeding inserts

Migration `0050` seeds the same policies for these clients where their rows already exist; [`an_install_already_at_0049_gives_every_client_a_refresh_policy`](<../Persistence/SQLite Grant Store Explanation.md#item-tests--an_install_already_at_0049_gives_every_client_a_refresh_policy>) holds the two together.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs HOST_APP_REFRESH_POLICY tests="tests::seeding_inserts_each_owned_client_s_refresh_policy_and_keeps_the_owner_s"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs BROWSER_SESSION_CLIENT_REFRESH_POLICY}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs FHIR_UI_REFRESH_POLICY}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs LAUNCHER_REFRESH_POLICY}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs AUTHORIZATION_APP_REFRESH_POLICY}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs DATA_APP_REFRESH_POLICY}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs FHIR_SYNC_PEBBLE_REFRESH_POLICY}}

### `seed_dev_app_clients`

**Debug builds only: a client for each first-party app's local dev server.** The first-party apps ship from the published site, and their clients register its redirect. A debug build also gets a dev tile per app, whose launch URL points at the app's vite dev server on `localhost`, and that launch needs a client whose redirect is that exact loopback address. Each dev client is a separate client under its own id, because adding a plaintext loopback redirect to the production client would register it on a client a public website uses.

- **Ports come from the shared `dev-app-ports.json`**, embedded at compile time. The apps' dev seed and each app's `vite.config.ts` read the same file, so a redirect can't drift off the port its dev server listens on.
- **The redirect is the origin root**, except the OHIF viewer's, whose launch lands on `/fhir-viewer`, since redirect matching is exact.
- **Scopes mirror each app's production client**, which is what a dev build of the app asks for.
- **It is code, not a migration**, because migrations run in release databases too. The function, and its one call in the Tauri host, are compiled only into debug builds.
- **It upserts**, so a change to a definition lands on the next boot. They are trusted on first use, like any app the Owner approved.
- **Each is inserted with its production client's refresh policy**, as migration `0050` gives a dev client that already exists.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs seed_dev_app_clients}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs DEV_APP_PORTS_JSON}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs DevAppPorts}}

#### The scopes each dev client is allowed

Each app's test reads the app's own `config.ts`, the one place the app writes its scope string and client ids. A scope added on one side alone fails here, rather than at `/authorize` on a real device.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs PLOTS_DEV_SCOPES tests="tests::seeds_the_plots_dev_client_with_the_apps_own_scopes"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs SYNTHETIC_DATA_DEV_SCOPES tests="tests::seeds_the_synthetic_data_dev_client_with_the_apps_own_scopes"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs MEDICATIONS_DEV_SCOPES tests="tests::seeds_the_medications_dev_client_with_the_apps_own_scopes"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs STRENGTH_DEV_SCOPES tests="tests::seeds_the_strength_dev_client_with_the_apps_own_scopes"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ASSISTANT_DEV_SCOPES tests="tests::seeds_the_assistant_dev_client_with_the_apps_own_scopes"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs DERIVATION_DEV_SCOPES tests="tests::seeds_the_derivation_dev_client_with_the_apps_own_scopes"}}
