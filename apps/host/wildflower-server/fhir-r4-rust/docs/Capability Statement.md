# fhir-r4-rust FHIR R4 Capability Statement (server)

This describes the **server** — the running FHIR R4 endpoint served at the server's root, so its FHIR base is its origin. That server is [HeliosSoftware/hfs](https://github.com/HeliosSoftware/hfs) (HFS) embedded by `fhir-r4-rust` (see `src/lib.rs`); it opens a sqlite store and serves HFS's Axum router at the root.

**HFS's own `CapabilityStatement` is the source of truth for what the server supports.** HFS implements standard FHIR R4, and it publishes a live, machine-readable `CapabilityStatement` at `GET /metadata` (unauthenticated). For "does the server support _X_?", read that resource or the [HFS project](https://github.com/HeliosSoftware/hfs) — do not re-catalogue standard FHIR R4 here.

This doc records only where `fhir-r4-rust` **diverges from, or adds to, stock HFS**: the handlers we mount ahead of HFS's router, the auth wiring, and the store limitations that change observable behaviour. When a divergence is fixed or a new one is introduced, amend this list in the same change.

> The **client** side — what the `fhir-r4` TypeScript `HttpApi`/schemas declare and validate — is catalogued separately in [`fhir-r4/docs/Client Capabilities Reference.md`](../../../../../slices/fhir/fhir-r4/docs/Client%20Capabilities%20Reference.md). There is no automated drift guard between the two; they are hand-synchronized.

## Served at the root, on FHIR paths only

The FHIR API shares the server's root with the other slices (`/oauth`, `/apps`, `/health`, …). HFS answers through a fallback rather than a fixed set of routes, so the host can't merge it in beside them: `wildflower-server-rust`'s `root_fallback` sends a request no slice route claims to the (bearer-gated) FHIR router only when `is_fhir_r4_route` says it is FHIR's, and gives every other path the host's own `404`. FHIR's are: `POST /` (a batch or transaction at the base; a `GET /` is someone opening the server), a path under an R4 resource type (case-sensitive, from `helios_rest::fhir_types`), a system-level `$operation`, the web UI (`ui`) and its per-user settings (`_user`), `metadata`, `_history`, `_search`, `_liveness`, `_readiness`, HFS's bulk-data (`export*`, `bulk-submit-*`) and subscription (`ws`) surfaces, and the `.well-known/smart-configuration` and `.well-known/bulk-submit-jwks.json` documents. HFS's own `/health` is never reached: the host serves `/health` itself. Two of HFS's surfaces are not offered: its tenant administration (`/admin`) and console (`/console`) get the host's `404`, since the server keeps one tenant.

## Web UI (`/ui`) and its sign-in

HFS's web UI (`helios-ui`) is mounted at `/ui`, with its interactive login installed. The UI is a SMART client of this server's authorization server: `/ui/login` sends the browser to the authorization server's `/oauth/authorize` on the public origin with PKCE, as a public client the host seeds on every boot (a random client id, named "FHIR server UI", whose one redirect URI is `{public_origin}/ui/callback`, allowed `user/*.cruds`). `/oauth/authorize` issues nothing to a browser without a browser session: it sends that browser to the pairing page (`/oauth/pair?next=…`), and once the Owner approves the pairing the browser comes back to the same sign-in. The Owner approves the first sign-in like any other client's; later sign-ins from a browser with a session take the standing grant, and the UI session's tokens name that browser session, so revoking it ends them. `/ui/callback` redeems the code at the authorization server's token endpoint on the public origin, out through the relay, keeps the tokens server-side and gives the browser an `HttpOnly` `__Host-hfs_session` cookie (`hfs_session` on a plain-http origin, which only a local build serves at). Sessions live in memory: a restart signs the user out. The authorization server has no OpenID Connect, so a session's identity is its access token's `sub`, the UI's client id.

The UI verifies a session's access token on every page request, through the provider `fhir-r4-rust` gates the FHIR API with (`ui_session_token_provider` in `src/auth.rs`), so the UI and the API judge a token alike. A session whose token is no longer accepted still gets the UI's pages, whose FHIR calls answer `401`, but not the Home dashboard (`/ui`) or the subscriptions page (`/ui/subscriptions`), which answer `403`. The UI's tenant and bulk-import pages ask for a `system/*` scope; its sessions hold `user/*.cruds`, so those pages answer `403`. With no verifier, the UI is told every token is refused.

The UI's pages pass the host's bearer gate; HFS itself sends a visitor without a session to `/ui/login`. The pages' FHIR calls carry only the cookie, so `wildflower-server-rust`'s `session_cookie_bearer` layer, in front of both the UI's routes and the gate, presents the session's access token as `Authorization: Bearer` for a request from the server's origin with no `Authorization` of its own, and the gate and HFS check it like any other token. A request that also carries the browser session's `__Host-browser_session` cookie gets the UI session's bearer, so the UI always runs as its own signed-in user; only a page that asks for the browser session with `Wildflower-Session: browser` (the consent card) gets that session's bearer instead. A request is from the server's origin when every header the browser sent agrees: `Sec-Fetch-Site` is `same-origin` or `none`, and `Origin` is the server's origin; a write (any method but `GET`, `HEAD`, `OPTIONS`, `TRACE`) must send `Origin`. A write carrying the cookie from anywhere else is refused `403`, since the UI's own routes sit outside the gate and act as the session's user on the cookie alone; a read from elsewhere passes without the bearer, so a link into `/ui` still opens. HFS's UI applies the same test to its own routes: it refuses, `403`, any write under `/ui` from another origin, and a read from another origin that carries the session cookie unless the browser marks it as a navigation. Same-site is not enough: every server is a subdomain of its relay's domain, under `wildflowerhealth.io`, and neither is a public suffix, so another server behind the same relay, or a page on `wildflowerhealth.io`, is same-site, and its form posts carry the `SameSite=Lax` cookie. A browser opening the server's root (`GET /` asking for HTML) is sent to `/ui`.

The UI's per-user settings (`/_user/settings`: theme, saved and recent queries, …) are stored in the health data's own sqlite file, in HFS's `user_settings` table, so they survive a restart and go wherever the health data goes. HFS keys them by the caller's token `iss` and `sub`. Since a session's `sub` is the UI's client id, everyone who signs in to one server's UI shares one settings document. The UI also tracks its bulk export jobs in that document; without a settings store it turns its bulk export and import pages off.

## Bulk `$export` (run in-process)

The system, Patient and Group `$export` operations are served, with HFS's default settings (a 24-hour output TTL, at most 4 jobs in flight per tenant). helios-rest only accepts and tracks jobs, so the embedding runs the rest itself: `fhir-r4-rust`'s `BulkExportWorker`, which `WildflowerServer::serve` runs until its shutdown, claims one job at a time and runs it, and every 5 minutes deletes the record and files of each job whose output has outlived the TTL. A shutdown hands a running job back, so the next start runs it again. The job records live in the health data's sqlite file, and deleting that file from the data-management screen removes the whole `fhir-exports` folder at the next start. Each job's NDJSON files are staged under the server's `fhir-exports` folder (`{tenant}/{job_id}/`), and a client only ever gets them by downloading them from HFS's `/export-file` route on the public origin. That route takes the bearer that kicked the export off, and HFS allows the download to the job's owner, or to a token with a `user/*` or `system/*` wildcard scope, holding read on the file's resource type. A kick-off that names no `_type` exports the types its token may read, and is refused when the token may read none. Bulk submit (`$bulk-submit`) is not wired.

## SQL-on-FHIR (`$sql-run`, `$sql-export`)

Both operations are served, and the web UI's SQL pages run on them. HFS asks a token for the search scope on every resource type a query reads, and a `patient/` scope is not enough, since a view cannot be confined to one patient. `$sql-export`'s files are kept in `fhir-exports/sql/{job_id}/` in the server's folder, and are downloaded from HFS's `/export` route on the public origin.

## SMART App Launch discovery override

`GET /.well-known/smart-configuration` is handled locally (`src/smart_configuration.rs`), mounted ahead of HFS with HFS's router as the fallback.

HFS's built-in discovery doc is shaped for **SMART Backend Services** — it advertises `client_credentials` with `token_endpoint_auth_methods_supported: ["private_key_jwt"]` only. Public **SMART App Launch** clients (e.g. the SMART growth-chart sample) need the `authorization_code` grant and an `authorization_endpoint`. Our override advertises the authorization server's authorize, token, revocation and registration URLs at the host root, so a SMART app fetches discovery here and follows the links straight to the authorization server for the authorize/token exchange and to revoke its tokens, and the launcher to register an app's client. Its `capabilities` also list `wildflower-server`, which is how a client (`authorization-core`'s discovery) tells a Wildflower server from a plain SMART server answering at the same kind of URL.

The document advertises only what is served. Every endpoint URL in it is a route on the server's origin (`wildflower-server-rust`'s `every_endpoint_smart_discovery_advertises_is_routed` walks them), except `management_endpoint`:

- **`management_endpoint`** is the hosted Wildflower Authorization app, pointed at this server: `<AuthorizationAppBase>?iss=<issuer>`. The host sets the base (`authorization_app_base_url` in `tauri-shared-config.json`, `https://authorization.wildflowerhealth.io/`).
- **`wildflower_authorization_api`**, a Wildflower extension field, is the authorization server's JSON API base, `<origin>/authorization/`. The app reads it, so it never hardcodes a server path.
- **`grant_types_supported`** and **`token_endpoint_auth_methods_supported`** are what `/oauth/token` accepts: the `authorization_code`, `refresh_token` and device-code grants; a client secret in a Basic header or the form body, or `none` for a public client.
- **`revocation_endpoint`** is `/oauth/revoke`, RFC 7009 token revocation. A client presents one of its own access or refresh tokens and authenticates as it does at `/oauth/token`. A refresh token ends its whole family; an access token is denylisted until it expires. An unknown token, one already dead, and another client's token all get `200` and are left alone.
- **`registration_endpoint`** is `/authorization/register`, RFC 7591 client registration, with each client's RFC 7592 configuration endpoint beneath it. It takes a bearer covering a `wildflower/Client.*` scope, not open registration; the authorization server's [Threat Model](../../authorization-server-rust/docs/Threat%20Model%20Explanation.md) says what it can and cannot change.
- **`authorization_response_iss_parameter_supported`** is `true`: every authorization response names the server as `iss` (RFC 9207; see the authorization server's [client callback](../../authorization-server-rust/docs/Book/Domain/Authorization%20Code%20Explanation.md#the-client-callback)).
- There is no `introspection_endpoint`: none is served.

## `$everything` operation (`GET /Patient/{id}/$everything` is ours)

`GET /Patient/{id}/$everything` is implemented locally (`src/patient_everything.rs`), mounted ahead of HFS, so HFS's own handler for that path is never reached: a `POST` to it answers `405`. HFS serves its type-level `GET|POST /Patient/$everything`, which returns each compartment type the token may search. The local handler delegates data-fetching back into HFS's own handlers in-process (a `read` for the Patient, then an indexed `subject=` search per related type), re-driving a clone of HFS's router with sub-requests that carry the caller's `Authorization` header, so HFS's SMART v2 scope enforcement stays in the path exactly as for a direct `GET /Patient/{id}`. An `{id}` outside FHIR's id grammar (`[A-Za-z0-9\-\.]{1,64}`) names no Patient and answers `404` with no sub-request.

Narrowings relative to spec FHIR `$everything`:

- **Patient only.** No `$everything` on other resource types; such a request falls through to HFS, which has no handler for it either. (The `fhir-r4` client likewise declares `$everything` on Patient only — see the client doc.)
- **Related resources are the patient-referencing types in the `RELATED_RESOURCE_TYPES` table — `Observation`, `MedicationRequest` and `DiagnosticReport` today.** FHIR `$everything` returns every resource in the patient's compartment; we include only the types in that table (searched on their `subject` reference). Adding a type is a one-row change to the table — record it here in the same change.
- **Related-resource matching is server-side and fully paged.** HFS indexes `Observation.subject` / `MedicationRequest.subject` / `DiagnosticReport.subject` because the embedding now loads the full R4 `SearchParameter` set (see "SearchParameter index" below), so each related type is gathered with an indexed `GET /{Type}?subject=Patient/{id}` search that HFS filters, and the handler follows the search bundle's `next` cursor link to exhaustion. There is no in-memory `subject.reference` match and no single-page / store-wide candidate cap — a patient's related resources are returned in full regardless of how many the patient or the store holds. (`subject` is used rather than the `patient` search parameter because `subject` indexes a plain reference, whereas `patient`'s `.where(resolve() is Patient)` expression depends on `resolve()` at index time.)
- **Partial scope degrades gracefully.** A related-type search that fails (non-200 or an unreadable body) is logged and treated as _no matches_ rather than aborting; only the primary Patient read is fatal (its `401`/`403` propagates verbatim). A token that can read Patient + Observation but not MedicationRequest still gets a Bundle with the Patient and its Observations.
- **`_count` and `Bundle.total`.** `_count` truncates the combined matched related set (the primary Patient is always included on top); `Bundle.total` reflects the returned (post-truncation) entry count, not the grand match total.

## `$set-context` operation (added; HALO, system level)

`POST /$set-context` is implemented locally (`src/set_context/`), mounted ahead of HFS. It is HALO's [`$set-context`](https://simplifier.net/guide/halo/Home/FHIR-Artifacts/Operation-set-context), which a launcher calls to get the `launch` value for a SMART App Launch. It takes a FHIR `Parameters` and answers one, as `application/fhir+json`. The launch is the authorization server's, minted through the `SoftwareIdLaunchMinter` port the host fills. It is for one OAuth client, binds the patient the request names if any, expires five minutes after it is minted, and works for one `/oauth/authorize` by that client, where the request still needs the Owner's approval or a standing grant that covers it.

- **Gated on `wildflower/launch`**, checked before the body is read. A token without it is `403`d naming only that scope, so it learns nothing about an app id. `wildflower/launch` is a known scope, so the `wildflower/*` resource wildcard doesn't cover it.
- **The app id** is the app's HALO catalog id, read under either of HALO's spellings: `appID` (its parameter table and `OperationDefinition`) or `appId` (its request examples). It must be a non-empty `valueString`, HALO's type for it, with no `part` or `resource`. It names the OAuth client registered with that `software_id`, which registration keeps to one client.
- **The patient** is optional. It must be a `valueReference`, HALO's type for it, with no `part` or `resource`, whose `reference` is `Patient/<id>` or that path under this server's FHIR base (its origin), with `<id>` in FHIR's id grammar (`[A-Za-z0-9\-\.]{1,64}`) and not made of dots alone (`.`, `..`). A `type`, if given, must be `Patient`; a `display` is ignored. Another server's reference, another resource type's, a versioned one (`…/_history/<version>`), a contained or logical one, and a repeated `patient` are refused. The launch binds the bare id (`pat-1`), which the request the launch starts records, the consent card shows by name, an approval must name, and the token carries. Nothing checks that the patient exists or that the caller's token can read them: binding a patient gives nobody access to them, since the app's request still needs the Owner's approval for that patient, or a standing grant whose patient limit admits them.
- **A launch** answers `200` with `launchID` and an informational `outcome`.
- **Every other parameter is refused**, not ignored, with `not-supported` naming it: HALO's `encounter`, `fhirContext`, `fhirUser`, `need_patient_banner`, `intent`, `smart_style_url`, `tenant` and `resources`, and any name HALO doesn't define, whatever it carries.
- The body is read up to 64 KiB.

Each answer's status, following HALO's list where it is specific:

| Status | `outcome` code     | When                                                                                                                      |
| ------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `200`  | `informational`    | A launch was minted.                                                                                                      |
| `400`  | `structure`        | The body isn't a FHIR `Parameters`.                                                                                       |
| `400`  | `required`         | No app id.                                                                                                                |
| `400`  | `invalid`          | The app id repeated (under either spelling, or both), empty, not a `valueString`, or carrying a `part` or `resource`.     |
| `400`  | `invalid`          | The patient repeated, not a `valueReference` with a `reference`, of a `type` other than `Patient`, or not on this server. |
| `400`  | `not-supported`    | Any other parameter.                                                                                                      |
| `401`  | —                  | No bearer (the host's gate).                                                                                              |
| `403`  | —                  | The bearer doesn't cover `wildflower/launch` (the shared insufficient-scope body).                                        |
| `403`  | `forbidden`        | The app's client is disabled, as browser pairing answers for a disabled client.                                           |
| `404`  | `not-found`        | No client is registered under the app id.                                                                                 |
| `405`  | `not-supported`    | Any method but `POST`, with `Allow: POST`.                                                                                |
| `409`  | `multiple-matches` | More than one client is registered under the app id, which registration refuses.                                          |
| `413`  | `too-long`         | The body is over 64 KiB.                                                                                                  |
| `415`  | `not-supported`    | A `Content-Type` other than `application/fhir+json` or `application/json`; with none, the body is read as JSON.           |
| `500`  | `exception`        | The launch wasn't recorded.                                                                                               |

`/$set-context/`, with a trailing slash, isn't the operation: it reaches HFS, which answers `404`.

Where this departs from HALO's definition:

- **The app id is required.** HALO makes `appID` optional (`0..1`; a jurisdiction may require it). Without it there is no client to bind the launch to, and this server mints no unbound launch.
- **Both spellings are read.** HALO's table and `OperationDefinition` say `appID`; its examples say `appId`.
- **The patient isn't checked to exist.** HALO has the reference name a resource in `resources` or one already on the server; here it must be written as one on this server, but it isn't read.
- **`resources` is refused**, so `resourcesResponse` is never answered. HALO's transaction `Bundle` is for a launcher whose data lives outside the FHIR server; here the data is already in this server.
- **HALO's other launch parameters are refused** (`encounter`, `fhirContext`, `fhirUser`, `need_patient_banner`, `intent`, `smart_style_url`, `tenant`): launch contexts carry none of them.
- **A refusal is an output `Parameters`** holding the error `outcome`, not a bare `OperationOutcome`. Statuses HALO doesn't list for a case (`403`, `409`, `413`, `415`, `500`) are the standard ones it allows.
- **Authorized by scope, not user.** HALO says the call is authorized at the user level. Tokens here name no user (`sub` is the client id), so the gate is the `wildflower/launch` scope.

The CapabilityStatement lists the operation: `GET /metadata` is handled locally (`src/capability_statement.rs`). It reads HFS's own statement in-process, with the caller's headers but `Accept-Encoding`, and adds `set-context` to `rest[0].operation`, citing `http://fhir.infoway-inforoute.ca/io/HALO/OperationDefinition/set-context`, the `url` HALO's `OperationDefinition` declares. An answer from HFS other than a JSON `200` is passed on as it is. The amended statement is compressed for a caller that accepts it, as HFS compresses its own. Any other method on `/metadata`, and `/metadata/`, still reach HFS.

## `base_url` (the public origin, for every caller)

HFS's `base_url` is the prefix of every URL it emits: search Bundle `self`/`next` links, `entry.fullUrl`, and a create's `Location`. It is the bare `public_origin`, from `FhirR4Config::public_origin`, set once when `setup_fhir_r4` builds HFS's router.

The `$everything` and SMART discovery overrides above emit their URLs on the same origin.

## `SearchParameter` index (full R4 set, indexed at write time)

`fhir-r4-rust` loads the **complete HL7 FHIR R4 `SearchParameter` bundle** into HFS. HFS's SQLite backend registers SearchParameters from a filesystem `data_dir`; the R4 `search-parameters.json` ships as a **deployed asset** (see `assets/README.md`) — a bundled resource, not embedded in the binary — and the host points `FhirR4Config::search_parameter_data_dir` at the directory holding it, which `setup_fhir_r4` passes to the backend via `SqliteBackendConfig { data_dir: Some(...) }` (`src/lib.rs`). HFS reads it read-only and extracts and indexes every standard R4 search parameter for a resource **at write time**. `setup_fhir_r4` fails fast if the bundle is missing from that directory, rather than silently falling back to the minimal index.

Consequences:

- Standard type-level and compartment searches resolve server-side: `Observation` by `subject`/`patient`/`code`/`category`/`date`/`status`, `Patient` by `name`/`identifier`/`birthdate`, and so on for every stored type.
- This is what lets `$everything` (above) delegate an indexed `subject=` search instead of matching in memory.

Two limits worth noting:

- **Write-time indexing / no automatic reindex.** HFS indexes on create/update, so only resources written **after** the SearchParameter set is in place are searchable. This embedding is local-first and pre-release with no production stores, so we rely on the **fresh-store assumption**: existing dev stores predate any real data and are recreated, so no one-time backfill is shipped. The same holds across HFS releases: opening a store migrates its schema (`SqliteBackend::init_schema`), but an index row keeps the values the release that wrote it computed until its resource is written again. HFS has a `$reindex` operation for an existing store, which this embedding does not wire: `POST /$reindex` answers `501`.
- **`data_dir: None` is no longer used.** The historical narrowing where the backend opened with `data_dir: None` (only a ~9-parameter `_id`/`_lastUpdated` fallback index, so `subject`/`name`/`code`/compartment searches returned nothing) no longer applies.

## App state as `Basic`

A client may keep [SMART App State](https://hl7.org/fhir/smart-app-launch/STU2.1/app-state.html) here as `Basic` resources. Nothing is mounted for it: HFS serves `Basic` like any other resource type, so this section is what HFS answers, each item pinned by a test in `tests/basic_app_state.rs`. The discovery document does not list `smart-app-state`: that capability promises access control the server does not have (#2039).

A client can rely on:

- **Create.** `POST /Basic` answers `201` with the state as sent plus a server-made `id` and `meta.versionId` `"1"`, an `ETag` of `W/"1"`, and a `Location`. An `id` or `meta.versionId` in the request is replaced, not refused. A create or an update sent with `Prefer: return=minimal` answers the same status and headers with no body; with `return=representation` or no `Prefer`, the state.
- **The state text comes back as sent.** A top-level extension's `valueString` round-trips byte for byte. The App State page's 256 KB limit on a create's body is not applied: the only limit is the FHIR API's own, 1 GiB a request.
- **Search by code and subject.** `GET /Basic?code=<system>|<code>&subject=<reference>` finds one subject's state of that code, so two states of one subject are told apart by `code`. `code` alone finds that code's state for every subject and for none; `subject:missing=true` finds only state with no subject.
- **Versions.** An `ETag` is `W/"<meta.versionId>"`. `PUT /Basic/<id>` with the current `If-Match` answers `200` with the next version; with a stale one, `412`, and the state is unchanged. `DELETE /Basic/<id>` with the current `If-Match` answers `204` with no body, after which a read answers `410` and no search finds the state; with a stale one, `412`, and the state is kept. Once state is deleted, an update or a delete that carries `If-Match` answers `412`.
- **One state per code and subject, if the client asks.** `POST /Basic` with `If-None-Exist: code=…&subject=…` answers `200` with the state already stored and creates nothing.

**Store and search `subject` as an absolute reference**, `<FHIR base>/Person/owner`, as the App State page requires. HFS stores a reference as written and matches the two search forms differently:

| Stored `subject.reference`           | `subject=Person/owner` | `subject=<FHIR base>/Person/owner` |
| ------------------------------------ | ---------------------- | ---------------------------------- |
| `Person/owner`                       | found                  | not found                          |
| `<FHIR base>/Person/owner`           | found                  | found                              |
| `https://other.example/Person/owner` | found                  | not found                          |

The absolute search matches the whole URL; the relative one matches the type and id on any server. State stored with a relative reference is invisible to a client that searches as the page says.

A client cannot rely on:

- **`If-Match` being required.** HFS's `require_if_match` covers every resource type and is off. An update without the header replaces the state, a delete without it deletes, and an update without it to a deleted state's id stores the state again (`201`). Only a client that always sends the header is protected from another's write, and only from clients that do the same.
- **`code` and `subject` staying as created.** An update that changes either is stored (`200`); the page has it refused with `412`.
- **Access control.** HFS gates `Basic` by SMART v2 scope like any other type and nothing narrows it to an app's own state: a token holding `system/*` or `user/*` reads and writes every app's state, and `system/*.rs` reads it (#2039). The page's own scope, `Basic.cuds`, reaches everything but a read by id. A scope narrowed to one state code (`Basic.cuds?code=…`) reaches nothing. A `patient/` scope reaches only the `Basic` resources in its patient's compartment, those whose `subject` or `author` is that patient, so state whose subject is the Owner `Person` is outside it unless its `author` is that patient.
- **Reading the `ETag` header from a page on another origin.** A FHIR response exposes only HFS's own `preference-applied` and `x-hfs-peek` to such a page (`Access-Control-Expose-Headers`; `wildflower-server-rust`'s `api_cors_layer` adds none), so it is sent `ETag` and `Location` but cannot read them, and builds the tag from the body's `meta.versionId` (`wildflower-server-rust`'s `a_cross_origin_fhir_read_is_sent_an_e_tag_it_is_not_shown`).

## The Owner `Person`

A token names no user: its `sub` is the client. A resource that must name one, such as app state's `Basic.subject`, names the Owner `Person`, whose logical id is `owner` on every server (`OWNER_PERSON_ID`), so a client learns it from nothing but the FHIR base: `<FHIR base>/Person/owner`. `FhirR4Routers::ensure_owner_person`, which the host awaits in `set_up` before it serves, stores it if the store has never held a `Person/owner`: one a client has written is left as it is, and one that was deleted is left deleted (`tests/owner_person.rs`; `wildflower-server-rust`'s `a_new_server_holds_the_owner_person`). The step tells the two apart by reading it: the store answers a deleted resource as gone and one never stored as absent. App state keeps naming a deleted Owner and is still found by that subject, since HFS does not check that a reference's target is stored. It is an ordinary resource: any token with a `Person` write scope can change or delete it.

The server stores it with nothing but a narrative that says what it is:

```json
{
  "resourceType": "Person",
  "id": "owner",
  "text": {
    "status": "generated",
    "div": "<div xmlns=\"http://www.w3.org/1999/xhtml\">The owner of this server. The server stores this record so that apps can keep their settings under one subject.</div>"
  }
}
```

It is part of the health data, so someone looking through the record meets it: in a `Person` search (`GET /Person`, which is what the web UI's Resources page runs), in the history of the type and of the whole server (`GET /Person/_history`, `GET /_history`), and in a system-level `$export`. It links to no `Patient`, so a Patient or Group `$export` leaves it out, and `Patient/{id}/$everything` returns no `Person` at all.

## Auth is off unless a verifier is given

When `setup_fhir_r4` is given an `AccessTokenVerifier`, HFS auth is enabled: `VerifyingBearerProvider` in `src/auth.rs` hands each bearer to it, maps the verified token to HFS's `Principal` (subject, issuer, `jti`, expiry, SMART v2 scopes and, as its launch context, the token's `patient`), and HFS gates each FHIR operation against those scopes. HFS confines a `patient/` scope to that patient's compartment, and a `patient/` scope whose token names no patient reaches nothing. The one exception is a read by id of a `Medication`, `Practitioner` or `Organization`, which belongs to no patient and so is in no compartment: a `patient/` scope that reads the type reads any one of them by id, so an app can follow a prescription to its medicine and prescriber (`src/patientless_read.rs`). Searching them, their history, writing them and reading them as an entry of a batch or an `_include` stay confined. A rejected token is an authentication failure; a verifier that can't decide (its keys or revocation records unreadable) is an internal error, so the request is refused, never admitted. In the app the host fills the port with the authorization server's own token verifier, run in process: the same check its gates run — signature against the stored keys, `iss` and `aud` both the server's origin (`FhirR4Config::public_origin`), and revocation, both the per-`jti` denylist and the per-subject epoch. Validating a token never calls the server over HTTP: HFS fetches no JWKS. When no verifier is given, the FHIR surface is unauthenticated, and HFS refuses, `403`, a write that a browser marks as coming from another origin.

Either way, a fixed set of discovery/health paths stays unauthenticated per the SMART spec (`UNAUTHENTICATED_FHIR_PATHS` in `src/lib.rs`): `/metadata`, `/.well-known/smart-configuration`, `/$versions`, `/_liveness`, `/_readiness`.
