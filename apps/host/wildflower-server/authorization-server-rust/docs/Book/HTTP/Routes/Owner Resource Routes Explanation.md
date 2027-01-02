# Owner Resource Routes

{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/grants/mod.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/grants/list_all.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/grants/get_by_id.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/grants/revoke_by_id.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/mod.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/list_all.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/update_by_id.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/mod.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/create.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/get_by_id.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/delete_by_id.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/browser_sessions/mod.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/browser_sessions/list_all.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/browser_sessions/revoke_by_id.rs}}
{{#covers apps/host/wildflower-server/authorization-server-rust/src/http/routes/resets.rs}}

These routes are the Owner's view of what they have let in, and the switches to take it back: **the standing grants** apps hold, **the apps** themselves, **the browsers** the server has signed in, and **a reset**, one switch for all of them at once. The Owner's access-management screens call them with the Owner's token, and the launcher registers and deletes an app's client through the registration routes with its own.

They live under `/authorization`, behind [`require_valid_session`](<../Middleware Explanation.md#item-require_valid_session>), and are uncached. Each handler takes its capability through `Scoped<…>`, which needs **one scope per resource and permission**: `wildflower/Grant.r` and `.d`, `wildflower/Client.c`, `.r`, `.u` and `.d`, `wildflower/BrowserSession.r` and `.d`; a reset needs every one of the deletes it is made of. A token without it gets a `403` naming the missing scope, before the handler runs. The Owner's scopes cover every one of them. The capability is the only way to the store, so the scope can't be skipped.

## `http::routes::grants`

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/grants/mod.rs self}}

### `openapi_router`

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/grants/mod.rs openapi_router}}

### `list_all`

The handler reads through the [grants reader](<../../Capabilities/Access/Grants Explanation.md>)'s [`list`](<../../Capabilities/Access/Grants Explanation.md#item-GrantsReader--list>).

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/grants/list_all.rs handle_list_grants}}

### `get_by_id`

The handler reads through [`get`](<../../Capabilities/Access/Grants Explanation.md#item-GrantsReader--get>).

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/grants/get_by_id.rs handle_get_grant}}

### `revoke_by_id`

**Revoking a grant takes back everything it let the app hold.** The [grants revoker](<../../Capabilities/Access/Grants Explanation.md>)'s [`revoke`](<../../Capabilities/Access/Grants Explanation.md#item-GrantsRevoker--revoke>) owns the cascade: the grant is deleted, the app's refresh-token families are expired, and its revocation epoch moves to now, so its live access tokens die too. It needs `wildflower/Grant.d` alone, not `wildflower/Token.d`.

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/grants/revoke_by_id.rs handle_revoke_grant}}

The [Smoke](<../../Integration Tests/Smoke Explanation.md>), [Grant Flows](<../../Integration Tests/Grant Flows Explanation.md>), [Revocation](<../../Integration Tests/Revocation Explanation.md>), [Device Code](<../../Integration Tests/Device Code Explanation.md>) and [Scope Gating](<../../Integration Tests/Scope Gating Explanation.md>) tests hold these routes to listing, a `404` for an unknown id, the revocation cascade, and the read and delete scopes.

## `http::routes::clients`

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/mod.rs self}}

### `openapi_router`

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/mod.rs openapi_router}}

### `list_all`

The list comes from the [clients reader](<../../Capabilities/Access/Clients Explanation.md>)'s [`list`](<../../Capabilities/Access/Clients Explanation.md#item-ClientsReader--list>), as [`ClientView`](<../../Capabilities/Access/Clients Explanation.md#item-ClientView>)s. The secret's hash never leaves the server, and the essential apps (see [`is_essential_client`](<../../Domain/Client Explanation.md#item-is_essential_client>)) are marked so the list offers no switch for them. **Each app also says whether the registration endpoint will refuse to register over or delete it, and why**: `kept` is `server_defined` or `host_ensured`, as the refusal names it, and `null` for an app it won't refuse. An app registered for a HALO catalog entry carries it as `softwareId`, `null` for any other. `PATCH` answers with the same body.

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/list_all.rs ClientBody}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/list_all.rs ClientBody::from}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/list_all.rs handle_list_clients}}

### `update_by_id`

**The Owner may change two things about an app: whether it is disabled, and its refresh policy.** A body carries exactly one of them; one with both, or neither, is refused. Any time sent disables the app now, stamped with the server's clock, so a disable can't be scheduled or backdated. The [clients updater](<../../Capabilities/Access/Clients Explanation.md>)'s [`set_disabled_at`](<../../Capabilities/Access/Clients Explanation.md#item-ClientsUpdater--set_disabled_at>) is what refuses an essential app. A refresh policy is replaced whole, each limit in seconds, and a limit under a second or past the 365-day ceiling is refused as the body is read. **Each field is read on its own before one is required** ([`UpdateClientFields`](#item-UpdateClientFields)), so the `422` names what was wrong: the limit and its range, or that the body must send exactly one change.

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/list_all.rs RefreshPolicyBody}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/list_all.rs RefreshPolicyBody::from}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/update_by_id.rs UpdateClientBody}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/update_by_id.rs DisabledAtChange}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/update_by_id.rs RefreshPolicyChange}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/update_by_id.rs UpdateClientFields}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/update_by_id.rs UpdateClientBody::try_from}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/update_by_id.rs refresh_policy_from_body}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/clients/update_by_id.rs handle_update_client}}

The [Client Management](<../../Integration Tests/Client Management Explanation.md>) tests hold these routes to listing without secrets, the server's own time, idempotence, refusing a body without `disabledAt`, the essential apps, a `404` for an unknown app, a disabled app being refused at `/oauth/authorize` until it is re-enabled, a refused body saying why, and a changed refresh policy applying on the next refresh.

## `http::routes::register`

**The standard way to add and remove an app's client**: RFC 7591's registration endpoint at `/authorization/register`, and RFC 7592's client configuration endpoint for each client beneath it. The launcher calls them when the Owner adds an app from the catalog or removes one. The bodies use the RFCs' names and shapes, and a refused registration answers with RFC 7591's error codes. The deliberate departures from the RFCs are listed on the module:

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/mod.rs self}}

### `openapi_router`

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/mod.rs openapi_router}}

### `create`

**The handler reads the RFC metadata into a registration; the [clients registrar](<../../Capabilities/Access/Clients Explanation.md>)'s [`register`](<../../Capabilities/Access/Clients Explanation.md#item-ClientsRegistrar--register>) decides what it does to the stored row.** Reading the metadata is where the endpoint's limits are: `token_endpoint_auth_method` must be `none`; there must be 1 to 20 redirect URIs, even for a client that only uses the device flow, and each must be an absolute URL by the rule `/oauth/authorize` holds a presented one to ([`parse_redirect_uri`](<../../Domain/Authorization Code Explanation.md#item-parse_redirect_uri>)), with no fragment, and `https`, or plain `http` only to a loopback host ([`is_https_or_loopback`](<../../Domain/Authorization Code Explanation.md#item-is_https_or_loopback>)): `localhost`, `127.0.0.0/8` or `[::1]`, so an app's own scheme is refused; a `client_id` and a `software_id` are at most 255 characters and a `client_name` at most 100, none blank nor holding a control character; a `client_id` and a `client_name` hold no bidirectional formatting character, so neither can render as another name, and a `client_id` is not `.` or `..`, which a URL can't carry as a segment, the rule trust on first use holds a new `client_id` to as well ([`is_registrable_client_id`](<../../Domain/Client Explanation.md#item-is_registrable_client_id>)); an `initiate_login_uri` is held to what a redirect URI is, since a launcher sends the browser there, and a `logo_uri` is `https`; a `scope` string is at most 4096 characters. **Fields that contradict each other are refused**, since the client they describe couldn't work: grant types that never get a first token, response types the grant types don't imply, `offline_access` without the `refresh_token` grant type. A body that isn't JSON, or a field of the wrong type, is refused with the same error body. Metadata the server doesn't use is ignored. A created client is a `201`; one already registered is a `200`. The answer is the stored client, never a secret or a registration access token, with the `registration_client_uri` the [`RegistrationEndpoint`](<../Extractors Explanation.md#item-RegistrationEndpoint>) names.

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/create.rs ClientMetadata}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/create.rs ClientRegistration::try_from}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/create.rs is_displayable_name tests="tests::a_displayable_name_has_no_control_or_bidirectional_formatting_character"}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/create.rs redirect_uris_of}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/create.rs grant_types_of}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/create.rs ensure_consistent}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/create.rs response_types_for}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/create.rs ClientInformationResponse}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/create.rs ClientInformationResponse::new}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/create.rs handle_register_client}}

### `get_by_id`

The handler reads through the [clients reader](<../../Capabilities/Access/Clients Explanation.md>)'s [`get`](<../../Capabilities/Access/Clients Explanation.md#item-ClientsReader--get>). The path segment is percent-decoded, so a `client_id` that isn't a plain segment reads back from the URI it was given.

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/get_by_id.rs handle_get_client}}

### `delete_by_id`

**Deleting a client takes back everything it was issued.** The [clients deleter](<../../Capabilities/Access/Clients Explanation.md>)'s [`delete`](<../../Capabilities/Access/Clients Explanation.md#item-ClientsDeleter--delete>) owns the cascade: the client's revocation epoch moves to now, its grants, authorization codes, requests and the launch contexts bound to it are deleted, its refresh-token families expired, its row deleted, the Owner prompt republished, and its epoch moved again. It needs `wildflower/Client.d` alone. The caller's own client, read from its claims through `Authenticated<LiveSessionReader>`, is refused, so an app can't delete itself into a "new app" warning.

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/register/delete_by_id.rs handle_delete_client}}

The [Client Registration](<../../Integration Tests/Client Registration Explanation.md>) tests hold these routes to registering under a presented or a minted id, reading back through the `registration_client_uri`, a registered client signing in with no change shown, filling only a seeded client's blanks, refusing metadata outside a registration or contradicting itself and the RFCs' error codes, ignoring unknown metadata, the input limits, no `PUT`, no caching, no route without a token, the delete cascade with a code, a device request and an access token outliving neither a delete nor a registration again, the caller's own client, the server-defined clients, the clients the host ensures (and a preview of the launcher signing in under its client) and the three scopes.

## `http::routes::browser_sessions`

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/browser_sessions/mod.rs self}}

### `openapi_router`

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/browser_sessions/mod.rs openapi_router}}

### `list_all`

**Every browser signed in right now**, newest first, each marked when it is the caller's own. The [browser sessions reader](<../../Capabilities/Access/Browser Sessions Explanation.md>)'s [`list_live`](<../../Capabilities/Access/Browser Sessions Explanation.md#item-BrowserSessionsReader--list_live>) gives the list. The caller's `sid` comes from `Authenticated<LiveSessionReader>`, which reads only the caller's own claims.

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/browser_sessions/list_all.rs BrowserSessionBody}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/browser_sessions/list_all.rs BrowserSessionBody::from}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/browser_sessions/list_all.rs handle_list_browser_sessions}}

### `revoke_by_id`

**Revoking a browser session ends everything minted under it**: the browser's own token, and every access token and refresh family an app it signed in to holds. The caller may revoke its own session, which signs that browser out. It goes through the [browser sessions revoker](<../../Capabilities/Access/Browser Sessions Explanation.md>)'s [`revoke`](<../../Capabilities/Access/Browser Sessions Explanation.md#item-BrowserSessionsRevoker--revoke>).

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/browser_sessions/revoke_by_id.rs handle_revoke_browser_session}}

The [Browser Sessions](<../../Integration Tests/Browser Sessions Explanation.md>) tests hold these routes to listing live sessions, revoking one, signing out the caller's own, ending an app authorized in a revoked session, and their scopes.

## `http::routes::resets`

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/resets.rs self}}

### `openapi_router`

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/resets.rs openapi_router}}

### `handle_create_reset`

**A reset starts the server's access over, and keeps the browser that asked signed in.** The body names the [`AccessReset`](<../../Domain/Access Reset Explanation.md#item-AccessReset>), and the [resetter](<../../Capabilities/Access/Resets Explanation.md>)'s [`reset`](<../../Capabilities/Access/Resets Explanation.md#item-AccessResetter--reset>) carries it out. The caller's `sid` comes from `Authenticated<LiveSessionReader>`, as the browsers list's does.

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/resets.rs ResetRequest}}

{{#item apps/host/wildflower-server/authorization-server-rust/src/http/routes/resets.rs handle_create_reset}}

The [Access Resets](<../../Integration Tests/Access Resets Explanation.md>) tests hold this route to refusing every old token issued to a client, keeping the caller's browser session, asking the Owner again, leaving only the clients the server keeps, refusing a bad body, and its scopes.
