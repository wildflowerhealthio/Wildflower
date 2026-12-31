# Apps Explanation

What an "app" is in Wildflower, how its launch target is resolved, and where a
user's PHI can and can't go when they launch one.

## What an app is

An app is a thing the user launches from the home screen. On the launcher's
home screen it is an app of a HALO catalog, or a bookmark the Owner made (see
[The launcher's home screen](#the-launchers-home-screen)). The server also
keeps a registry of apps, each row naming a web page and the template that
launches it, which the rest of this page describes; the launcher's home screen
is not built from it.
Whether it is a [SMART app](#smart-apps), which earns its own bearer for the
API, decides how it reaches the patient's data; every app reaches the FHIR
server at the server's public origin.

The homescreen is the server's **launcher**, a web page (the hosted
`launcher-web` at <https://launcher.wildflowerhealth.io> unless the server's
record names another), never a page the server serves. The base opens it with
an EHR launch: the host mints a `launch` through the server's authorization
server and opens the server's launcher URL with `iss`, the server's FHIR base,
and that `launch` in its query (`launch_url` in `servers-rust`), in the in-app
browser, signed in as the Owner with a one-time code. The launcher then
launches the server's apps over the network like any other caller (see
[Auth posture and the remote trust boundary](#auth-posture-and-the-remote-trust-boundary)).

An app's assets are served from its own origin, never the host's. Growth Chart,
Medication Viewer, and PRECISE-HBR are third-party apps. The **first-party** apps —
Medications (`medications`), the Server Docs
console (`server-docs`), Importer (`importer`), the OHIF imaging viewer
(`ohif-viewer`), Strength (`strength`), Plots (`plots`), the
Synthetic Data Loader (`synthetic-data`), the Assistant (`assistant`) and
Derivation (`derivation`) — are
published on GitHub Pages by `.github/workflows/deploy-github-pages.yml`,
each on its own origin, `https://<app>.wildflowerhealth.io/`, and launched
from there.
Serving the deployed copy means a shipped app updates when the site deploys
rather than when the user installs a new desktop build.

An app reaches PHI through `{origin}` in its stored launch template, and every
launch substitutes the server's public HTTPS origin (`https://<domain>`, from the
server's record), whoever the caller is: it is the only origin the server is
served at. The launch never consults the tunnel. The trade-off: with the assets
remote and the FHIR server reached at its public origin, a launch needs the
network even on-device.

The SMART apps this repository publishes (every app that mounts
`smart-app-react`'s `SmartAppRoot`) send nothing from the browser but their FHIR
traffic until the visitor answers a telemetry consent dialog, which comes before
anything else on the page. Only after a yes do they report to Sentry, each to
its own project: crash reports, which can carry data the app loaded, and
anonymized performance data, each behind its own switch. See the
[Telemetry Explanation](../../slices/telemetry/docs/Telemetry%20Explanation.md).

### Dev rows

In **debug builds only** each first-party app additionally gets an `<id>-dev`
row bound to that app's vite dev-server port (pinned once in
`dev-app-ports.json`, which the Rust seed embeds and the vite
configs read through the shared `devAppServer` helper in the root
`vite.config.base.ts`), so a developer's local build is what the row launches.
Those rows are a runtime seed (`apps-rust/src/dev_seed.rs`), never a migration —
migrations run unconditionally, so a migration-seeded dev row would exist in
release databases too.

The launcher's home screen lists catalog apps, so it shows no dev rows. A dev
row launches whatever is serving the port — the vite (or preview) server
when it is up, nothing when it is down. Each SMART dev row has its own OAuth
client (the authorization server's `seed_dev_app_clients`) whose id equals the dev app id and
whose redirect URI, `http://localhost:{port}` plus the app's callback path, is
what `/authorize` matches.

## The launcher's home screen

On a Wildflower server the launcher keeps its home screen on the server as
[SMART App State](https://hl7.org/fhir/smart-app-launch/STU2.1/app-state.html):
one `Basic` with the code `https://launcher.wildflowerhealth.io|home-screen`
and the subject `<FHIR base>/Person/owner`, holding an ordered list of catalog
apps (a catalog and the app's `id` in it) and bookmarks (a name, an optional
subtitle and an `https` URL). Each change is one write over the version read
(`If-Match`), so a change made on another device first is never overwritten,
and what a newer launcher wrote there that an older one doesn't understand is
kept as it was. Any app holding a wildcard scope can read and write this
resource (#2039).

When the launcher finds no home screen on the server, it writes Wildflower
Health's apps in the catalog copy it ships with as the home screen. It does
so whenever no home screen is found. It adds no app to the server: a tile
whose app the server doesn't hold for its catalog entry asks to add it, with
the same confirmation as Browse apps. That includes an app the server set up
itself or the Owner approved at a first sign-in, until it is added here.

A catalog app's tile launches through HALO's `$set-context`: the launcher
posts the app's catalog `id` as `appID`, the server mints a launch for the
client registered for that `id`, and the tab goes to the catalog entry's
`launchUrl` with `iss` (the FHIR base) and that `launch` added, nothing else.
A refusal stays on the home screen with the server's outcome. A bookmark is a
plain link. A server whose SMART configuration advertises no
`registration_endpoint`, or whose CapabilityStatement lists no `set-context`
operation, is told it needs an update, and nothing is written to it.
`apps-core-js` and `apps-react` in `apps/launcher/` hold the details.

## SMART apps

An app is a **SMART app** iff it carries a `client_id` that references a row in
the authorization server `clients` table. SMART-ness is derived from that relation to a
registered OAuth client, which is more direct (and can't drift) than inferring it
from a `{launch}` placeholder in a URL template. The SMART client type —
**public** or **confidential** — is carried by the linked `clients` row; it is
documented here, not separately badged.

A SMART app's launch carries a SMART App Launch `launch` value in place of
`{launch}`. The launch endpoint mints it through the authorization server, which records
it as a launch context for the app's `client_id`. The app's `/oauth/authorize`
must present it within five minutes, as that client, and it works once (see the
authorization server's [Jargon Explanation](../../slices/authorization/docs/Jargon%20Explanation.md)).
A non-SMART app has no OAuth client to bind a launch to, so its `{launch}` is
empty.

## Data model

One **`app_registrations`** table holds the whole app: `id` (the global id
space, an explicit PK), `position` (UNIQUE, for ordering + drag-to-reorder),
`on_homescreen`, `name`, `subtitle`, `url` (the launch template), and the soft
`client_id` reference.
`PUT /home-screen` is the single writer of ordering + `on_homescreen`.

The `url` is an origin-independent template (`domain/app_url.rs`): an absolute
`http(s)://` URL, which may embed `{origin}` and `{launch}` tokens. Anything else —
`javascript:`, `data:`, a protocol-relative `//authority`, a `/path` or leading
`{origin}` that would resolve against the host's own origin — is rejected on
write, and a stored value that no longer parses fails the read as a typed error.

Every app can be deleted: `DELETE /apps/{id}` drops its row. A user-deleted seed
stays deleted across upgrades, because each seed migration runs once per
database.

### The registration is the wire shape

`GET /apps` (and `PUT /home-screen`) return `AppRegistration[]` — one flat shape
per app: `id`, `onHomescreen`, `name`, `subtitle?`, `url`, and `isSmart`
(derived from `client_id`). The array order is the display order (`position`
stays on the host). `GET /apps/{id}` returns the same shape for one app.

The `url` on the wire is the **stored template**, never a resolved launch URL:
the concrete target — with the server's public origin and, for a SMART app, a
fresh `{launch}` substituted — is materialized only by the launch endpoint
(`POST /apps/{id}`), per request.

### Creating and editing

`POST /apps` creates an app and `PUT /apps/{id}` replaces its content, both from
the same JSON body (`name`, `subtitle`, `url`). The server mints
a created app's id; the app lands at the end of the homescreen, with no
`client_id`. A replace is a full **content** replace —
`on_homescreen` and display order stay owned by `PUT /home-screen` — and an
unknown id is a `404`. Both answer with the stored registration.

### `client_id` is a soft reference

The `app_registrations.client_id` column references `clients.client_id` but is
**not** an enforced SQL foreign key. The `clients` table is owned by the
authorization server; an enforced cross-slice FK would couple the apps migrations to
the authorization server's schema and impose a migration ordering across slice boundaries,
violating the slice layering. So the column is a plain reference: the apps slice
derives `isSmart` from its presence alone and never reads the `clients` table. The
invariant — every seeded `client_id` corresponds to a seeded authorization server client —
is held by keeping the two slices' seeds in lockstep (the seeded apps'
`client_id`s in the apps migrations, the matching clients in the authorization server
ones), each guarded by its own seed test, rather than by the database.

A client's redirect URIs are absolute URLs, matched by exact equality at
`/authorize`. Each first-party client registers its published callback page —
the root of its own origin, `https://<app>.wildflowerhealth.io/`, for most apps,
`https://ohif-viewer.wildflowerhealth.io/fhir-viewer` for OHIF, each followed
by the app's path on `https://wildflowerhealth.io`, which redirects there; its `<app>-dev`
sibling registers `http://localhost:{port}` plus the same path.

## Auth posture and the remote trust boundary

The whole `/apps` API is reached only through the server's tunnel listener, and every
route is behind the **authorization server bearer gate** (which inserts the caller's scope
claims). On top of that each route is **scope-gated** through the shared
default-safe capability pattern (`scope-capabilities-rust`; see
[Scope-Gated Endpoints How-To](../Authorization/Scope-Gated%20Endpoints%20How-To.md)),
so an under-scoped caller gets a `403 { error: "InsufficientScope", missingScopes }`:

- `GET /apps`, `GET /apps/{id}`, `POST /apps`, `PUT /apps/{id}`,
  `DELETE /apps/{id}` and `PUT /home-screen` are gated on
  `wildflower/Apps.{r,c,u,d}` — a read/create/update/delete grant per capability.
- The launch (`POST /apps/{id}`) is gated on the static `wildflower/launch`
  **umbrella** alone, which the `Scoped<AppLauncher>` extractor enforces (a
  _known_ scope, granted explicitly — the `wildflower/*` wildcard does not cover
  it). What a **SMART** app (a host-only `client_id`) may then do is bounded at
  its own `/oauth/authorize`: its authorization code carries only what both its
  approval and the launching browser's session allow (see the authorization
  [Jargon Explanation](../../slices/authorization/docs/Jargon%20Explanation.md)).
- Every launch rides the same bearer gate: a registry launch answers
  `200 { url }` to every caller, and `$set-context` answers its `launchID`, and
  the page navigates the tab there — a redirect would be followed invisibly by
  `fetch` rather than moving the tab. A launcher home tile is a real link to the
  launcher's launch route (`/home/launch/{id}`): a plain click launches in place, and
  a ctrl/cmd/shift or middle click opens the new tab inside the click (so no
  popup blocker stops it) and launches into it on this page's session. A tab
  the browser opens by itself from the link has no session. The signed-in
  launcher's URLs don't name a server, so that tab lands on the server picker.

### No launch sets a cookie

No launch plants a session for the app it opens: the server's only cookies,
the browser session's and the FHIR web UI's, are for its own pages. A SMART app earns its own bearer through its
OAuth flow. A non-SMART app has no credential of its own, so only a SMART app
reaches the API.

## See also

- [Apps Store Explanation](./Store%20Explanation.md) — how `apps-rust` persists
  the registry and the invariants its writes hold.
- [Origins Explanation](../Origins/Explanation.md) — the public origin `{origin}`
  resolves to.
