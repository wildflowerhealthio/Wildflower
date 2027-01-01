# Client

{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/client/mod.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/client/kind.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/client/registration_source.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/client/refresh_policy.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/client/presented_change.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/client/registration.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/essential_client.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/domain/kept_client.rs}}

A **client** is an app that asks for access to the Owner's FHIR server: a SMART app in a browser, a Pebble companion, the host app. It names itself with a `client_id` on every request. A client that can keep a secret is **confidential** and authenticates with [its credentials](<Client Credentials Explanation.md>); a client that can't (a single-page app, a native app) is **public**.

Every client has a **registration**: the redirect URIs it may send a browser back to, the scopes it may ask for, and the grant types it may use at `/oauth/token`. **Who defines the registration decides how a request is judged against it.** A few clients belong to the server itself, and their registration is fixed: a request is held to it as it stands. Every other client is **trusted on first use**. An app the server has never seen isn't turned away at `/oauth/authorize`. Its request goes to the Owner with a warning, and the Owner's approval writes the registration, or widens it when a known app steps outside what it registered.

An app can also be registered before it ever signs in, at the registration endpoint (RFC 7591), which is how the launcher adds an app from the HALO catalog. **A registered client is trusted on first use like any other**: a request inside its registration shows the Owner no change, and one outside it still goes to the Owner with a warning. With the device code among its grant types, its allowed scopes also open the device flow to it, and are what a device consent card for it offers and is capped by. The endpoint creates a registration, or names a stored one the presented registration is within, filling only its blanks: an empty **`software_id`** (the catalog entry it was registered for), launch address (`initiate_login_uri`) or logo (`logo_uri`), and a placeholder name. Those three are what a launcher needs to show an app and open it, so it reads them here rather than from a catalog. It never widens or narrows a registration, never renames a client named for real, never repoints a `software_id`, launch address or logo, and never writes over a server-defined client or one the host ensures.

That warning is the **presented client change**: what approving the request would change in the app's registration. Nothing, if the request stays inside it; create it, for an app the Owner has never approved; or widen it, by a new redirect, new scopes, or both. The change is derived from the current row on every read, never stored, so a consent prompt opened after the row moved shows the move. A request that would change the registration never skips the Owner, even when a [standing grant](<Grant Explanation.md>) would cover it.

Every client also has a **refresh policy**: how long its [refresh families](<Refresh Token Explanation.md>) last once it has signed in. **The registration says what an app may ask for; the policy says how long a yes keeps working.** Three settings: an idle limit, a maximum lifetime, and whether a family ends when the [browser session](<Browser Session Explanation.md>) that minted it expires. The browser session decides who may start things; the policy decides how long an app that has already started keeps going. The Authorization app's families last half an hour unused and end with their session; a data app's outlive the session for up to thirty days, and ten unused, so one opened weekly never signs in again for being idle. The policy is set when the client is registered (by a migration, by boot-time seeding, or, from its scopes, by the Owner's first approval or the registration endpoint) and afterwards only the Owner changes it.

Four clients the Owner can't switch off at all, because they are how the Owner gets in: they are **essential**. Two of them, the Launcher's and the Authorization app's, are how the Owner gets in from a browser: **the host ensures them**, defining their registrations at every boot for the launcher and the Authorization app the server is configured with, and the registration endpoint can't register over or delete them. Between boots they are trusted on first use, so a copy of either app served at another address still signs in under the same client, with the Owner's warning, until the next boot.

## `domain::client`

### `Client`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/mod.rs Client}}

#### `is_registration_fixed`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/mod.rs Client::is_registration_fixed}}

#### `allows_redirect_uri`

**A redirect is allowed only if it is on the list, exactly**: no prefix or pattern matching.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/mod.rs Client::allows_redirect_uri}}

#### `allows_scopes`

**A client may ask for any scope one of its allowed scopes [covers](<Scopes Explanation.md#item-allowed_scope_covers>).** The device flow asks this at `/oauth/device_authorization`, which refuses a request that steps outside. The test builds its client from the [shared client fixture](<Test Fixtures Explanation.md#client>).

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/mod.rs Client::allows_scopes tests="allows_scopes_tests::allows_scopes_is_coverage_aware"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/mod.rs Client::allows_scope}}

## `domain::client::kind`

### `ClientKind`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/kind.rs ClientKind}}

### `AllowedGrantType`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/kind.rs AllowedGrantType}}

#### `ALL`

The host app's seeded client is allowed every grant, and so is a client trusted on first use when an approval creates it.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/kind.rs AllowedGrantType::ALL}}

## `domain::client::registration_source`

### `RegistrationSource`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/registration_source.rs RegistrationSource}}

## `domain::client::refresh_policy`

### `RefreshPolicy`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/refresh_policy.rs RefreshPolicy}}

#### `trusted_on_first_use`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/refresh_policy.rs RefreshPolicy::trusted_on_first_use tests="tests::a_first_use_client_s_policy_follows_its_scopes"}}

#### `after_widening`

**A widening only ever tightens a policy.** An app that can now manage the server ends with its browser session and goes idle within two hours, the policy migration `0050` gives such a row, while a limit the Owner already set tighter stays.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/refresh_policy.rs RefreshPolicy::after_widening tests="tests::a_widening_into_a_wildflower_scope_tightens_the_policy"}}

#### `family_deadline`

**A family's deadline is its earliest limit.** Starting a family sets it, and each rotation moves it, so an idle limit slides forward with use but never past the maximum lifetime or the ceiling.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/refresh_policy.rs RefreshPolicy::family_deadline tests="tests::the_deadline_is_the_earliest_limit"}}

#### `is_idle_limit_reached`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/refresh_policy.rs RefreshPolicy::is_idle_limit_reached}}

#### `is_max_lifetime_reached`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/refresh_policy.rs RefreshPolicy::is_max_lifetime_reached}}

### `refresh_limit_from_seconds`

The Owner's edit at `PATCH /authorization/clients/{clientId}` reads each limit through it.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/refresh_policy.rs refresh_limit_from_seconds tests="tests::a_refresh_limit_is_positive_and_within_the_ceiling"}}

## `domain::client::presented_change`

The tests judge requests at the [presented-change fixtures'](<Test Fixtures Explanation.md#client>) redirect, against clients built from the shared client fixture.

### `PresentedClientChange`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/presented_change.rs PresentedClientChange}}

#### `from_presented_registration`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/presented_change.rs PresentedClientChange::from_presented_registration tests="tests::an_unknown_client_would_create_its_registration tests::an_allowlisted_redirect_with_covered_scopes_changes_nothing tests::a_scope_covered_by_a_broader_registered_scope_changes_nothing tests::an_unregistered_redirect_would_widen_without_new_scopes tests::an_unparseable_scope_is_new_unless_registered_verbatim tests::the_change_agrees_with_what_it_reports"}}

#### `would_change_registration`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/presented_change.rs PresentedClientChange::would_change_registration tests="tests::unioning_the_requested_scopes_makes_the_next_request_change_nothing"}}

### `PresentedClientRegistration`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/presented_change.rs PresentedClientRegistration}}

### `uncovered_scopes`

The scope half of the change.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/presented_change.rs uncovered_scopes tests="tests::uncovered_scopes_are_reported_in_request_order"}}

## `domain::client::registration`

### `ClientRegistration`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/registration.rs ClientRegistration}}

#### `into_new_client`

**A registered client starts as one the Owner's first approval would have written**: public, trusted on first use, with the refresh policy its scopes give.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/registration.rs ClientRegistration::into_new_client tests="tests::a_new_client_is_public_and_trusted_on_first_use"}}

#### `is_within`

**Within means covered**: each presented redirect is registered, each presented scope is covered by an allowed one, as at `/oauth/authorize`, and each presented grant type is allowed. So a client whose registration trust on first use has widened, or a seeded one with two redirects, can still be added from the catalog.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/registration.rs ClientRegistration::is_within tests="tests::a_registration_is_within_a_client_when_the_client_covers_it"}}

#### `fill_blanks_of`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/registration.rs ClientRegistration::fill_blanks_of tests="tests::only_blanks_are_filled"}}

### `is_registrable_client_id`

**A `client_id` has one shape wherever a client is created.** The registration endpoint holds a presented `client_id` to it, and `/oauth/authorize` holds the `client_id` of a request that names no client to it before trust on first use carries the request to the Owner ([`CodeAuthorizationStarter::start`](<../Capabilities/OAuth/Code Authorization Starter Explanation.md#item-CodeAuthorizationStarter--start>)). So every client either door creates can be named by the by-id routes, and its id, which is its name until it is given one, can't reorder itself on the consent card. The rule refuses only control characters and the listed bidirectional formatting characters, so an id with another invisible format character (such as U+200B), with leading or trailing whitespace, or in another Unicode normalisation can still look like another client's id. A row that already exists is never held to it.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/registration.rs is_registrable_client_id tests="tests::a_registrable_client_id_is_presentable_and_not_a_dot_segment"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/registration.rs MAX_CLIENT_ID_CHARS}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/registration.rs is_presentable_text}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/registration.rs holds_bidirectional_formatting}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/registration.rs BIDIRECTIONAL_FORMATTING}}

### `mint_client_id`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/client/registration.rs mint_client_id tests="tests::a_minted_client_id_is_32_hex_characters"}}

## `domain::essential_client`

The host app's client is how the Owner reaches the server at all, the browser-session client is how a browser on the Owner's device signs in as the Owner, and the Launcher's and the Authorization app's are how the Owner works in a browser. {{#code-link apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsUpdater}} refuses to disable either, and the Owner's list of clients flags both.

### `is_essential_client`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/essential_client.rs is_essential_client tests="tests::only_the_owner_s_ways_in_are_essential"}}

## `domain::host_ensured_client`

**The host defines these two clients' registrations**, for the launcher and the Authorization app it is configured with: [seeding](<../Assembly/Seeding Explanation.md>) at every boot, and a [reset of the server's apps](<Access Reset Explanation.md>), set each back to that definition and enable it. They are also [essential](#item-is_essential_client), so no one disables them. {{#code-link apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsRegistrar}} and {{#code-link apps/host/wildflower-server/authorization-server-rust/src/domain/capabilities/access/clients.rs ClientsDeleter}} refuse both, by id, so no holder of a `wildflower/Client.*` scope can remove the Owner's way in. A server-defined registration would refuse a request outside it, and so would turn away a preview of the launcher signing in under its own client; these are not server-defined, so an Owner's approval may widen one until the next definition.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs self}}

### `is_host_ensured_client`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs is_host_ensured_client tests="tests::only_the_launcher_s_and_the_authorization_app_s_clients_are_ensured"}}

### The scopes and policies each app's client is defined with

The client ids and scopes are the apps' own, which a test reads out of each app's source.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs LAUNCHER_SCOPES tests="tests::the_ensured_clients_are_the_ones_the_apps_sign_in_as"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs AUTHORIZATION_APP_SCOPES}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs LAUNCHER_REFRESH_POLICY}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs AUTHORIZATION_APP_REFRESH_POLICY}}

### `HostEnsuredApps`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs HostEnsuredApps}}

#### `of`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs HostEnsuredApps::of}}

#### `define_clients`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs HostEnsuredApps::define_clients}}

### `HostEnsuredRegistration`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs HostEnsuredRegistration}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs HostEnsuredRegistration::client}}

### `app_root_of`

**The redirect is the one the app will present.** Each app returns from its sign-in to the folder of the page it was opened at, so the redirect is the configured page's path up to its last `/`, without query or fragment. A page named without a trailing slash (`https://apps.example/launcher`) is in the origin's root folder, so its redirect is `https://apps.example/`; a page naming a file (`…/launcher/index.html`) is in `…/launcher/`. A web server that answers the slash-less address by redirecting the browser to `…/launcher/` leaves the app presenting `…/launcher/` instead, which reaches the Owner with the warning: configure the address the browser ends up at. The table both this and the launcher's own sign-in are tested against is `tests/fixtures/app-roots.json`.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs app_root_of tests="tests::an_app_s_root_is_the_redirect_it_presents"}}

### `define_host_ensured_client`

**Every definition puts each registration back to exactly what the host defines.** A redirect the Owner approved for a copy of the app served elsewhere, a scope an approval added, and a launcher the host was configured with before are dropped, so a mistaken approval under the app's trusted name lasts only until the server next starts or the Owner resets its apps. A disable is cleared. A standing grant for a dropped redirect stays, but it can't bring the redirect back: a request to an unregistered redirect never takes the fast path ([`GrantCoverage::resolve`](<../Authority/Standing Grant Explanation.md>)), so it goes to the Owner with the warning again. A build whose constants ask for more scopes widens the row at its first boot, with no approval: the app is the server's own.

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/host_ensured_client.rs define_host_ensured_client}}

## `domain::kept_client`

**The server keeps the server-defined clients and the ones the host ensures**: the registration endpoint neither registers over nor deletes them. The Owner's list of clients says which, and why, so the launcher can tell before an add or a remove is refused. Whose client the caller is decides one more refusal, a caller deleting its own client, which no list can say.

### `KeptClient`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/kept_client.rs KeptClient}}

#### `of`

{{#item apps/host/wildflower-server/authorization-server-rust/src/domain/kept_client.rs KeptClient::of tests="tests::a_client_is_kept_as_the_registration_endpoint_refuses_it"}}
