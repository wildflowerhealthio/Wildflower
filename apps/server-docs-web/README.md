# server-docs-web

The static API console published at
<https://server-docs.wildflowerhealth.io>: an interactive
[Scalar](https://scalar.com) reference for the Wildflower server's HTTP API,
pointed at whichever running server the reader chooses.

It documents five slices, one sidebar group each, from the **committed OpenAPI
snapshots**:

| Sidebar group            | Snapshot                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------- |
| Wildflower Authorization | `apps/host/wildflower-server/authorization-server-rust/openapi/authorization-server-oauth.openapi.json` |
| Apps                     | `apps/host/wildflower-server/apps-rust/openapi/apps.openapi.json`                                       |
| Databases                | `apps/host/wildflower-server/databases-rust/openapi/databases.openapi.json`                             |
| Request log              | `apps/host/wildflower-server/request-log-rust/openapi/request-log.openapi.json`                         |
| FHIR R4                  | `slices/fhir/fhir-r4/openapi/fhir-r4.openapi.json`                                                      |

Those snapshots are the same files the per-slice Rust snapshot tests and the
`api-sync.yml` drift guard hold to the live routes, so publishing from them
needs no Rust toolchain in the Pages deploy and still cannot silently drift from
the server. See the
[OpenAPI Spec Drift How-To](../../docs/Effect/OpenAPI%20Spec%20Drift%20How-To.md).

Nothing loads from a CDN: the Scalar reference comes from its npm package and
the specs are imported as modules, so the whole console is one self-contained
bundle.

A static brand bar above the server bar links back to the Wildflower home
page. The icon (`public/app-icon.png`, copied from `apps/wildflower-site/marketing-site-web`)
and "Wildflower" wordmark match the look of `branding-react`'s `BrandBar`,
styled with the same palette the server bar already uses — no `branding-react`
dependency (this page is not React).

## The `?server=` contract

The console is a static page, so the API it documents is never its own origin.
The target lives in the URL:

```text
/server-docs                                      → no target; shows the connect choices
/server-docs?server=https://my-server.example.com → that origin
```

- There is no default. A load whose URL names no usable server has no target:
  the reference is not mounted and the page shows the connect choices, the
  ones `smart-app-react`'s `ConnectMenu` offers for a Wildflower server, from
  the same `smart-app-core` data and copy (`src/connect-choices.ts`):
  1. an **Official Wildflower Relay** name entry, for a server at
     `https://<name>.relay.wildflowerhealth.io`;
  2. a free entry for any other Wildflower server's URL;
  3. **Launch without a server**.

  The menu's demo-server presets are left out: the demo server is a plain
  SMART server, with none of the API this console documents.

- A relay or free-entry pick writes the canonical target into the URL as
  `?server=`, so a configured console is shareable as a link, and signs in to
  it straight away, as **Sign in** does. An entry that names no server is
  refused beside its field, with `ConnectMenu`'s wording.
- **Launch without a server** mounts the reference with no target, to browse
  it: the specs are the snapshots as committed, naming no server and declaring
  no bearer scheme, there is no **Sign in** button and no token, and Scalar's
  send button and "Open API Client" button are hidden (`hideTestRequestButton`,
  `hideClientButton`), since with no server Scalar would send to the page's own
  origin. Nothing is written to the URL, so a reload shows the connect choices
  again.
- With a target, the server bar shows it beside **Change server** and
  **Sign in**. **Change server** signs out, takes `?server=` out of the URL,
  unmounts the reference and shows the connect choices. It is disabled while a
  sign-in is on its way out, as **Sign in** is.
- A failed or cancelled sign-in comes back to the server it was started for,
  read from the retained sign-in request, with the reason on the status line.
- Only absolute `http:` / `https:` URLs are accepted. A `?server=` carrying
  anything else — `javascript:`, `data:`, protocol-relative `//host`, a bare
  hostname — names no server.
- A `?server=` link targets that server without signing in on its own.
- With a target, each spec is served to Scalar with that origin as its only
  `server` entry and with a bearer HTTP security scheme declared, so the UI
  offers a token field.
  The running host gates its admin surface on that bearer; the snapshots
  themselves carry no security metadata because the host applies the gate as a
  layer.
- The target doubles as the SMART `iss` for signing in — see below.
- Opened with a SMART launch instead (`?iss=<FHIR base>`, with the EHR's
  `launch` when there is one), the console targets the server `iss` names, its
  FHIR base (a Wildflower server serves FHIR at its root), over any `?server=`
  the link also carried. `iss` and `launch` are taken out of the URL and the
  target written in as `?server=` before anything reads it, and the console
  signs in straight away (see "Opened with a launch" below).

The document transforms and the Scalar configuration are pure functions in
`src/spec.ts` and `src/configuration.ts`, unit-tested beside them; the `?server=`
parsing itself lives in `authorization-core/smart-client` (every static Wildflower
page that targets a reader-chosen server needs it), and `src/connect-choices.ts`
holds the connect choices, each entry checked by `smart-app-core`'s rule for
what it names, or why it names none.
`src/arrival.ts` holds how a load settles what it arrived with: the query it
leaves in the address bar after a launch or a return leg, and the sign-in
controls it resets when the back-forward cache restores it.
`src/main.ts` is the DOM and history wiring.

The configuration also turns off two Scalar defaults that would otherwise reach
third parties: its `web` layout proxies "send" through `https://proxy.scalar.com`
unless `proxyUrl` is set (that would hand a reader's request, bearer token
included, to a service we don't run),
and `withDefaultFonts` pulls webfonts from `fonts.scalar.com`. Both are asserted
in `configuration.test.ts`.

## Signing in

The server bar's **Sign in** button runs a SMART standalone launch against the
target, so "send request" works with a real token instead of one pasted in by
hand. A pick from the connect choices runs the same sign-in once it has written
`?server=`, unless this page cannot reach the server (see the end of "Sign-in
works from wherever the console is served").

### The flow

1. **Discovery.** The console fetches
   `{server}/.well-known/smart-configuration` for the `?server=` target and
   reads `authorization_endpoint` and `token_endpoint` out of it; the target,
   a FHIR base, is the SMART `iss`. A Wildflower server serves FHIR at its root
   and answers that path from `apps/host/wildflower-server/fhir-r4-rust/src/smart_configuration.rs`
   (unauthenticated, exempt from the bearer gate), pointing it at its own
   authorization server and listing the `wildflower-server` capability, whether it is
   served at an origin or behind a path prefix. A target that is unreachable,
   answers 404 or with something else fails here, and the reason is shown in
   the server bar.
2. **Authorization.** The console redirects to the `authorization_endpoint` as
   the public PKCE client `664a01e8614050cd82ffe90350b81413` — S256 challenge, random
   `state`, `aud` the FHIR base discovery read (the server's origin for a
   Wildflower server), and the whole scope set the client is
   allowed to request. The Owner approves (or narrows) it on the server's own
   consent page; `allowed_scopes` is only the ceiling, so the grant is whatever
   they agree to.
3. **Redemption.** The server sends the browser back with `code`, `state` and
   `iss`, the console checks the `state` against what it stashed and the `iss`
   as `authorization-core` does (RFC 9207), redeems the code at the
   `token_endpoint` with the PKCE verifier (no client secret — a static page
   keeps none), and prefills every source's bearer field with the access token.
   The authorization response is stripped from the address bar immediately,
   on a failed return as on a successful one: `code`, `state`, `error`,
   `error_description`, and the `iss` an authorization server may add to name
   itself (RFC 9207), all through `authorization-core/smart-client`'s
   `searchWithoutAuthorizationResponse`.

Back from the authorization server can restore the console from the
back-forward cache as it left, its **Sign in** button disabled and the status
line asking the server how to sign in. On that restore (`pageshow` with
`persisted`) the button and status line start over.

The client is registered by
`apps/host/wildflower-server/authorization-server-rust/migrations/0007_seed_wildflower_server_docs_client`
re-keyed to that random id by `0028_rekey_site_app_clients`, and given its
own origin's redirect by `0037_add_app_origin_redirect_uris`;
`src/smart-client.ts` is the browser-side reading of that row's `client_id` and
`allowed_scopes`, and must match them. The **redirect URI is not read from
there** — see below.

Every fallible step of that is typed: the pure validation (discovery metadata,
the `state` round trip, the token response) returns an `Either` with a tagged
error on the left, the async edges (the discovery fetch, the PKCE digest, the
token POST) are `Effect`s failing with the same errors, and "this page load is
not a return leg" is an `Option`, not a failure. `main.ts` is the only place an
Effect is run: one handler renders any error's `reason` on the status line.

Scalar's own OAuth2 support is deliberately **not** used. It authorizes
per-document, so a five-slice console would ask the reader to sign in five times;
it drives the flow through a popup whose location it polls, which would boot a
second copy of this bundle inside the popup; and it generates `state` with
`Math.random`. The flow above is a few hundred lines of dependency-free code in
`authorization-core/smart-client` (`smart-discovery.ts`, `pkce.ts`,
`authorization-flow.ts`, `sign-in.ts`), all unit-tested there and shared with the
hosted launcher, and it puts one token into all five documents through Scalar's
`authentication` configuration block. This console supplies the app-specific
half — client id, scopes and the `sessionStorage` key the retained sign-in
request is namespaced under — from `src/smart-client.ts`, and derives its
redirect URI.

### Opened with a launch

A link carrying a SMART launch (`authorization-core/smart-client`'s
`arrivingSmartLaunchFrom` reads it, as every Wildflower page a launch can open
does) starts the sign-in on load, with no click: an EHR's `launch` works once
and only for a few minutes. The authorization request carries that `launch`,
making it an EHR launch; a lone `iss` is a standalone launch against the
server it names. A target this page cannot reach (plain http off loopback,
from the https console) is not signed in to, and the status line says why. A
reload finds no launch left to spend, since it is gone from the URL.

### Where the token lives

**In one variable in `main.ts`, for the life of the tab.** Never
`localStorage`, never `sessionStorage`, never a cookie: this is a public origin
and the token can be admin-capable. Scalar's `persistAuth` — which would write
the whole auth block, token included, to `localStorage` — is explicitly off and
asserted off in `configuration.test.ts`. Signing out drops the variable; closing
the tab does the same. The spirit is the embedded store's in
[Auth Token Storage Explanation](../../slices/authorization/docs/Auth%20Token%20Storage%20Explanation.md).

The one thing that does touch `sessionStorage` is the retained sign-in request —
the PKCE verifier, the `state` and the target server — because a full-page
redirect leaves nowhere else to keep it. It holds no credential, and it is
deleted the moment the console comes back, before the code is redeemed. Any
refresh token the server returns is discarded: there is no session to refresh
into.

### Sign-in works from wherever the console is served

The console does not carry a list of addresses it is allowed to sign in from.
It **derives** its `redirect_uri` from where the page is being served, with
`authorization-core/smart-client`'s `redirectUriForPage` — the page's own directory
URL, which is what the SMART apps (`apps/medications/medications-web`,
`apps/importer-web`) do too. One build
therefore signs in from the published site, from a PR preview under
`https://server-docs.wildflowerhealth.io/pr-<n>/`,
and from `vp run -F @wildflowerhealthio/server-docs-web dev`, with nothing to keep in step.

`/oauth/authorize` still matches `redirect_uri` by exact string equality, and
the seed carries only the published URL. The other addresses are **not**
rejected: for every client but the host app's, an unregistered redirect
reaches the Owner's consent prompt as a "this redirect is new" warning, and
approving it adds the entry to the client row (`authorization-server-rust`'s
`domain/client/presented_change.rs`). The Owner's consent is the gate — which is
the honest one, since a static page cannot know what a given server's row holds.

Two properties make the derivation safe to rely on, both pinned by tests in
`authorization-core`:

- **It is stable across the round trip.** The value is derived from the page's
  directory, so the string sent to `/authorize` and the string derived again on
  the callback — which arrives carrying `code` and `state` — are identical.
  Exact matching is satisfied by construction.
- **It never downgrades.** Any `https:` page is accepted, and `http:` only on a
  loopback host (a dev server). A plaintext page elsewhere derives nothing,
  because the flow puts an access token in the browser.

Because the derived redirect URI carries no query string, `?server=` cannot ride
back in the URL: it travels in the retained sign-in request and is restored
when the console returns.

One consequence worth knowing when using a preview: a page served over https
pointed at a plaintext non-loopback server does not sign in, and the status
line says why as soon as the server is chosen, because the browser blocks
every request to it.

## The CORS caveat

Requests are sent **straight from the reader's browser** to the chosen server —
there is no proxy — so they are cross-origin and subject to the browser's rules.
The Wildflower API applies one CORS layer across its whole surface
(`api_cors_layer` in `apps/host/wildflower-server/wildflower-server-rust/src/http/middleware/cors.rs`),
which mirrors the requesting origin and headers back rather than sending `*`,
so the `Authorization` header is allowed and a cross-origin call from this
page is accepted by the server.

## Development

```bash
vp run -F @wildflowerhealthio/server-docs-web dev     # local dev server
vp run -F @wildflowerhealthio/server-docs-web build   # bundle into dist/
vp test                                  # unit tests for the parsing/transforms
```

`.github/workflows/deploy-pages-site.yml` publishes `dist/` at
<https://server-docs.wildflowerhealth.io/>, and `.github/workflows/pr-preview.yml`
publishes a PR's preview under `https://server-docs.wildflowerhealth.io/pr-<n>/`;
the build uses a relative `base` so the assets resolve from either.
