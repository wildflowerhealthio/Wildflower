# Seeding

{{#covers apps/host/wildflower-server/authorization-server-rust/src/seeding.rs}}

**Some rows must exist before anyone can ask for anything**: a key to sign tokens with, the server's own clients, and the clients of the Owner's way in from a browser. Seeding writes them at every boot, and is safe to run again. The signing key is inserted only when no key is active, and never rotated. The server's own clients are **upserted**: rewritten to match the code every boot, so their registrations follow the host's configuration and a store written by another build is corrected. The Launcher's and the Authorization app's clients are [ensured](<../Domain/Client Explanation.md#item-is_host_ensured_client>): **the host defines their registrations too**, for the launcher and Authorization app it is configured with, though between boots they are trusted on first use, so what the Owner approves for them (a preview's redirect) lasts until the next boot. An upsert keeps a row's registration time, any disable the Owner set, and its [refresh policy](<../Domain/Client Explanation.md#item-RefreshPolicy>): each client is inserted with its policy, and from then on only the Owner changes it. Migration `0050` gave the rows that already existed the same policies, and a test holds the two together.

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

The host app's and the browser-session [clients](<Setup Explanation.md#the-servers-own-clients>) are server-defined, public, and have no redirect URIs. The browser-session client has no grant type: its tokens are minted only at `/oauth/sign-in` and by the pairing page's poll, and neither is an OAuth flow.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ensure_essential_clients tests="tests::seeds_the_host_app_s_client_with_the_configured_scopes tests::the_default_host_app_s_client_is_allowed_openid_only tests::seeds_the_browser_session_client_with_the_owner_s_scopes"}}

#### `ensure_fhir_ui_client`

**The FHIR server's web UI signs its users in here** with the authorization-code flow, so its client follows the server's origin.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ensure_fhir_ui_client tests="tests::seeds_the_fhir_ui_client_for_this_servers_origin tests::the_clients_seeding_rewrites_are_server_defined"}}

#### `ensure_launcher_client`

**The Owner's way in from a browser is registered for the launcher the host opens.** The client id and scopes are the launcher's own, which a test reads out of its `src/sign-in.ts`.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ensure_launcher_client tests="tests::ensures_the_launcher_s_and_the_authorization_app_s_clients_where_no_row_holds_them tests::the_ensured_clients_are_the_ones_the_apps_sign_in_as"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs LAUNCHER_SCOPES}}

#### `ensure_authorization_app_client`

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs ensure_authorization_app_client}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs AUTHORIZATION_APP_SCOPES}}

#### `HostEnsuredRegistration`

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs HostEnsuredRegistration}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs HostEnsuredRegistration::client}}

#### `app_root_of`

**The redirect is the one the app will present.** Each app returns from its sign-in to the folder of the page it was opened at, so the redirect is the configured page's path up to its last `/`, without query or fragment. A page named without a trailing slash (`https://apps.example/launcher`) is in the origin's root folder, so its redirect is `https://apps.example/`; a page naming a file (`…/launcher/index.html`) is in `…/launcher/`. A web server that answers the slash-less address by redirecting the browser to `…/launcher/` leaves the app presenting `…/launcher/` instead, which reaches the Owner with the warning: configure the address the browser ends up at. The table both this and the launcher's own sign-in are tested against is `tests/fixtures/app-roots.json`.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs app_root_of tests="tests::an_app_s_root_is_the_redirect_it_presents"}}

#### `define_host_ensured_client`

**Every boot puts each registration back to exactly what the host defines.** A redirect the Owner approved for a copy of the app served elsewhere, a scope an approval added, and a launcher the host was configured with before are dropped, so a mistaken approval under the app's trusted name lasts only until the server next starts. A disable is cleared. A standing grant for a dropped redirect stays, but it can't bring the redirect back: a request to an unregistered redirect never takes the fast path ([`GrantCoverage::resolve`](<../Authority/Standing Grant Explanation.md>)), so it goes to the Owner with the warning again. A build whose constants ask for more scopes widens the row at its first boot, with no approval: the app is the server's own.

{{#item apps/host/wildflower-server/authorization-server-rust/src/seeding.rs define_host_ensured_client tests="tests::every_boot_defines_the_launcher_s_registration tests::ensuring_a_first_wildflower_scope_tightens_the_refresh_policy"}}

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
