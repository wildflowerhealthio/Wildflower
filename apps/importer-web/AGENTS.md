# AGENTS.md — apps/importer-web

The Importer, shipped as a SMART-on-FHIR app served from its own
origin on GitHub Pages (<https://importer.wildflowerhealth.io/>), with a debug-only dev row for local
development. It pairs
[`importer-react`](../../slices/importer/importer-react/AGENTS.md)'s
`ImporterScreen` with
[`anonymizer-react`](../../slices/anonymizer/anonymizer-react/AGENTS.md)'s
`AnonymizerScreen` under **Import | Anonymize** tabs (`react-tundraish`'s
`RouteTabs`, each tab a child route, `/import` and `/anonymize`) — the app
itself holds no importing or anonymizing logic, only the tab strip, the wiring
a SMART app needs, and the
one adapter the anonymizer's `serverSource` slot asks of a host (it wraps
`importer-react`'s `ServerSourceFileList`, capped at one pick, and hands that
file straight on — both slices' picked files carry `{ fileName, bytes }`, so
there is nothing to re-encode). The unselected
screen is unmounted, not hidden.

The app has one HTML entry, a relative `base`, a build into the package's own
`dist/`, a browser-history router at the served directory carrying a
SMART-built context, and a standalone
`ConnectMenu` beside the EHR launch. **Unlike the read-only SMART apps, this app
writes.** Everything that follows from that is called out below.

The npm package is `importer-web`. The app's tile id is `importer`, its
published path segment, as `medications` is the medications app's; its OAuth
`client_id` is a random id, `165cd26573e5ac72378e6ad2d2198330`. The debug-only
dev row is `importer-dev`, whose client is `57268ff88aea38d6a22de56ae53e2c28`.
Those identities are load-bearing — see
[Seeded registration](#seeded-registration).

## Layout

`src/` keeps the entry and the root at its top: `main.tsx` (the `index.html`
entry), `config.ts`, `app-root.tsx` (the package export), `app.tsx` (the
handshake gate, then `ImporterApp`, which builds the router) and `router.ts`
(`buildRouter` and the router context type). `routes/` holds the TanStack
file routes (the tree is generated into the git-ignored `src/routeTree.gen.ts`):

- `__root.tsx` is the page: the title, the open tab's subtitle (each tab's
  route names it in its `staticData.subtitle`), and `RouteTabs`, a pill track
  at every width (`whenNarrow="pill"`), as the import plan in its panel is
  made of cards. `app.tsx`'s `<main>` is the one 48rem column they and the
  open tab's screen sit in, as wide as the medications and strength apps'. A path no
  tab names shows `-importer-not-found.tsx`'s card in the tab panel, with no
  tab current, offering the Import tab.
- `index.tsx` redirects `/`, with `replace`, to the route a launch started on
  (`smart-app-react`'s `appRootRedirect`), else to `/import`.
- `import/route.tsx` mounts `ImporterScreen` under the Importer's first-run
  walkthrough (`-import-walkthrough.ts`, on `walkthrough-react`), whose steps
  point at the tabs, the source picker's controls (`importer-react`'s
  `ImporterWalkthroughAnchor`) and the root's Show walkthrough again link.
  It shows on a first visit, and again when that link opens the Import tab
  with `?walkthrough=show`. The link sits in a footer under the tabs, as the
  app has no settings or menu. The screen sits in a
  `CrashReportingBoundary` (`telemetry-react`) of its own, tagged
  `{ page: 'import' }`, with the walkthrough outside it. The screen throws
  what a delivery to its import's machine died of, which includes a defect
  in resolving a plan. That throw then shows the error view in the tab
  panel, under the page's `h1`, and is reported, where the router's own
  error component would catch it first and report nothing.
  `anonymize/route.tsx` mounts
  `AnonymizerScreen`, beside `-server-source.tsx`, the `serverSource` adapter
  only it uses.

## Why this app has a router and a bearer token

The wiring itself is **not this app's** — it lives in
[`fhir-r4-react/smart`](../../slices/fhir/fhir-r4-react/src/smart/smart-runtime.ts),
because every SMART app served from its own origin needs the same thing. `app.tsx`
imports `buildSmartRouterContext` from there directly — there is no local
re-export to edit, deliberately, so a change to the behaviour has to be made in
the one place that owns it. The guardrail listing the properties that must
survive is in [slices/fhir/AGENTS.md](../../slices/fhir/AGENTS.md).

Two facts about an app served off its own origin drive everything in that
runtime:

- **It is served from a different origin than the API** — the published Pages
  site (`https://importer.wildflowerhealth.io/`) in production, or the
  loopback dev origin (`http://localhost:5193/`) under the debug-only
  `importer-dev` row. The typed FHIR client emits _relative_ paths
  (`/DocumentReference`), which would resolve against the app's own
  origin and 404. So the layer prefixes them with the FHIR base the SMART
  handshake named.
- **The granted SMART token is its only credential.** So this app
  authenticates the way any SMART app does — with the token it was granted,
  attached as a bearer header.

`importer-react` reads its authed runner out of **route context**
(`fhir-r4-react`'s `useRunAuthed`), which is how every consumer of that package's
queries gets one. So this app's router supplies the same
`RouterContextWith<FhirR4ResourcesHttpApiClient>` shape, rather than the slice
package growing a second, prop-threaded way in. Its source-file list alone
reads the page's SMART runtime (`useRunSmart`), whose next-link read needs
`SmartClient`, so `ImporterApp` also sits under the `SmartRuntimeContext`
that `SmartHandshakeGate` provides. The router also carries the
tabs, so the address bar names the open one. A link from outside the page
still opens on Import: a visit with no callback in its URL goes through the
launch, whose redirect URI is the app directory.

## EHR launch and standalone launch

The app is reachable two ways, both wired here:

- **EHR launch** — the homescreen tile (the `importer` row) opens the app
  root with `iss={origin}` and a `launch`, and `SmartAppRoot` starts the
  SMART authorize redirect against that FHIR base at once. The app root is the
  redirect target too.
- **Standalone launch** — a visitor lands on the published `index.html` directly.
  With no OAuth callback in the URL, `app-root.tsx`'s `AppRoot` (the shared
  `SmartAppRoot` from `smart-app-react`) renders `SiteHeader` +
  `AppLanding` beside `ConnectMenu` (also `smart-app-react`) + `SiteFooter` in
  shared Wildflower chrome, where the user picks the FHIR server to import into.
  The root's `RootArrival` (`rootArrivalFrom`) tells the launch, the
  sign-in's return and the bare visit apart; a return's branch renders
  `BrandBar` + `App` instead.

Both run through the one registered client (the `importer` tile's, or the
`importer-dev` tile's in a vite dev build), whose redirect URI is the app root — so the same handshake
completion path serves both.

## Scopes: this app writes, and the two sides must match exactly

`src/config.ts` requests (in `smartRegistration`, for either launch):

```text
launch openid fhirUser system/DocumentReference.cruds
system/Patient.cruds system/Observation.cruds
system/Practitioner.cruds system/DiagnosticReport.cruds
system/Medication.cruds system/MedicationRequest.cruds
system/MedicationDispense.cruds system/ServiceRequest.cruds
system/ImagingStudy.cruds
```

SMART v2 letter granularity: `.cruds` (create + read + update + delete + search)
on every handled type. The app searches for existing archives and reads one back
by id (`DocumentReference`), searches the server's records of every type the
import plan finds candidates among (by `identifier`, and Patients and Practitioners
by name), and
every write is a `PUT /{type}/{uuid}`
update-as-create; `create` and `delete` are granted too even though the flow
issues neither today, so a server that gates update-as-create on `create`
accepts the writes and the set has room to grow.

- **Why writes at all.** Importing means persisting what a captured session
  contained. The auto-extracted write set is the archive `DocumentReference` the
  import writes, plus the `Patient` and `Observation` resources the
  registered `fhir-r4` source extracts out of a capture. `Practitioner`,
  `DiagnosticReport`, `Medication`, `MedicationRequest`, `MedicationDispense`,
  `ServiceRequest`, and `ImagingStudy` are also granted (`0009`): the `fhir-r4`
  source does not recognize those from HAR traffic, but the pharmacy sources,
  the LifeLabs reports and the DICOM studies decode to them.
- **Why `system/` and not `patient/`.** A HAR archive carries no `subject` — it
  records a browsing session, not a clinical fact about a person — so it is
  unreachable through patient context and a `patient/` scope would match
  nothing.
- **The pin.** This string MUST equal the `allowed_scopes` JSON array the
  `authorization-server-rust` migrations seed for the Importer's client — originally
  `0008_seed_wildflower_importer_client`, widened by
  `0009_widen_importer_client_write_scopes` (which broadens every type to full
  `.cruds` and adds `Practitioner`, `DiagnosticReport`, `Medication`,
  `MedicationRequest`, `MedicationDispense`, `ServiceRequest`, and
  `ImagingStudy`; `0015_repair_importer_client_write_scopes` re-applies it on an
  install that skipped it) — element for element: a scope the app requests but
  the client is not allowed fails the authorize step. **There is no
  cross-language test that checks this** — the repo's derive-both-sides pattern
  needs one source, and a SQL seed and a TS constant have none in common. So the
  pairing is held by three mirrors instead: the doc comment in `src/config.ts`,
  the migrations' own comments, and the exact
  vector asserted in `authorization-server-rust`'s `db/clients.rs`. Change
  one, change all four. A **dev** build authorizes against the sibling
  `importer-dev` tile's client instead (`authorization-server-rust`'s `seed_dev_app_clients`,
  see [Seeded registration](#seeded-registration) below), which carries the same
  set — widen it in step too, or `/authorize` fails only in a vite dev build. Do
  **not** invent a parity test that hand-copies the list a third time — that is
  the self-referential drift guard [Review
  Standards](../../docs/Agents/Review%20Standards%20Reference.md) names.

## Traps

- **Route only after the handshake.** The browser history, the basepath and
  building the router under `SmartHandshakeGate` are `smart-app-react`'s;
  the ordering rules are its
  [Routing a SMART app](../../slices/smart-app-react/AGENTS.md#routing-a-smart-app).
- **Plain `FetchHttpClient.layer`.** The importer's assets are served from
  wildflowerhealth.io and it writes to the FHIR base the handshake named; its
  only outbound traffic is that FHIR server and, once the visitor says yes in
  `SmartAppRoot`'s consent dialog, Sentry. `app.tsx` is
  the only file that names the real transport; `buildSmartRouterContext` keeps it
  a parameter so `app.test.tsx` can drive a stub.
- **`build` is `vp build`, with no `tsc` step.** The tsconfig sets
  `customConditions: ["source"]` so `tsc` and the bundler agree on which copy of
  `QueryClient` a slice's router context refers to. But under that condition a
  package-local `tsc` also re-typechecks _other_ workspace packages' sources
  under this app's compiler options (e.g. `erasableSyntaxOnly` rejects syntax in
  `kitchen-sink`), which fails on code this app does not own. Typechecking comes
  from `vp check`, which is CI's gate and resolves the same way the bundler does.
- **The app owns no importing or anonymizing surface.** `ImporterScreen` takes
  no props; `AnonymizerScreen` takes only the `serverSource` slot. Each owns
  every level below it (source pick → import plan → import, or source pick →
  preview → download).
  This app renders a heading, the Import | Anonymize tab strip, and the one
  screen the open tab's route mounts. Splitting a flow across that boundary opens
  two surfaces at once, and the accessibility tree hides it. Don't re-create any
  of the four levels here.
- **The open tab is the route, and the router is built once per context.**
  `ImporterApp` memoises the router on its context, so a tab switch is a
  navigation inside it, never a rebuild. Don't key the router, or anything
  above it, on the open tab.
- **The unselected tab is unmounted.** The two screens hold their own state
  (`AnonymizerScreen`'s pick, `ImporterScreen`'s staged batch and import plan), and switching
  tabs is a fresh mount of the other route, not a `display: none` swap — the
  accessibility tree only carries the surface the user is on, and a flip-back
  opens fresh at the picker. Do not lift screen state into the app to preserve
  it across tabs. Query results do survive, in the page's one `QueryClient`.
- **The app test must run through the real `buildSmartRouterContext`.** The
  slice's `importer-screen.test.tsx` mocks the `useRunAuthed` seam, so nothing
  down there ever puts a prefixed URL or an `Authorization` header on the wire.
  This app's test is the only place that does — keep it that way rather than
  stubbing the context here too.
- **jsdom's `TextEncoder` returns a foreign-realm `Uint8Array`** that the source
  file codec's `Uint8ArrayFromSelf` schema rejects on `instanceof`. Any test that
  mints a source file from a local pick needs the `RealmSafeTextEncoder`
  `vi.stubGlobal` workaround (copied from `importer-screen.test.tsx`); it is a
  jsdom artifact, not a bug in the codec.
- **`vp test` for this package needs the workspace-local binary**
  (`node_modules/.bin/vp`) — the global `vp`'s bundled vitest cannot resolve
  jsdom.

## Seeded registration

The app is registered as a row served from the published site, by two
migrations that must land together — an app registration whose `client_id` has no
registered client cannot launch:

- `apps/host/wildflower-server/apps-rust/migrations/0006_seed_wildflower_importer_app/` — the
  registration and its launch URL
  (`https://importer.wildflowerhealth.io/?launch={launch}&iss={origin}`
  since `0016_launch_first_party_apps_at_root`, and under the tile id
  `importer` since `0019_rekey_site_apps`).
- `apps/host/wildflower-server/authorization-server-rust/migrations/0008_seed_wildflower_importer_client/`
  — the OAuth client, re-keyed to `165cd26573e5ac72378e6ad2d2198330` by
  `0028_rekey_site_app_clients`. Its one registered redirect is
  `https://importer.wildflowerhealth.io/`, the page it launches from.

The `clientId` in `src/config.ts` must equal the registration's `client_id`,
the client's id in both.

A **debug build** additionally seeds an `importer-dev` row
(`apps-rust`'s `dev_seed.rs`) whose launch URL names this app's vite dev-server
port (`dev-app-ports.json` → `5193`), plus its sibling OAuth client
(`authorization-server-rust`'s `seed_dev_app_clients`) carrying the same write scopes. That
row is what a developer running `vp run -F @wildflowerhealthio/importer-web dev` launches;
there is no fallback build, so the tile opens nothing when vite is not holding
the port.

## Published on GitHub Pages

`.github/workflows/deploy-pages-site.yml` publishes this app's `dist/` at
<https://importer.wildflowerhealth.io/>, and `.github/workflows/pr-preview.yml`
publishes a PR's preview under `https://importer.wildflowerhealth.io/pr-<n>/`.
The relative `base: './'` in `vite.config.ts` and the router's basepath (the served directory, which
`smart-app-react`'s `openSmartAppPage` reads off the entry module's URL) are
the whole subpath mechanism. A deep link such as
`/anonymize` reaches the app through the site's 404 page, whose redirect
`main.tsx` completes (`restoreRedirectedUrl`). The marketing site links there from its infrastructure section
(`apps/wildflower-site/marketing-site-web/src/components/infrastructure.tsx`,
from the shared `APP_DESCRIPTIONS` entry).

## Boot and chrome

The entry runs on `smart-app-react`, the chrome every first-party SMART app
boots through (see [slices/smart-app-react/AGENTS.md](../../slices/smart-app-react/AGENTS.md)).
`main.tsx` imports the design-system stylesheet module (`react-tundraish/styles`:
tundra → tundraish → fonts; branding's tokens arrive through `branding-react`'s
JS entry), completes a GitHub Pages 404 redirect,
calls `addOsColorSchemeListener()`, and renders
`<AppRoot page={openSmartAppPage(import.meta.url)} />`. `AppRoot` (exported from `app-root.tsx` and from the
package's `"."` export as a `source`-only seam) is
`<SmartAppRoot app="importer" registration={smartRegistration} telemetry={smartAppTelemetry}>`
around `<App page={…} />`; `SmartAppRoot` holds every branch behind the telemetry
consent dialog and owns the `QueryClientProvider` and the chrome gate:

- **`LaunchRequest`** → the launch page (`BrandBar` over `Launching
  Importer…`), once the visitor has answered, while it starts the sign-in
  redirect.
- **`SignInReturn` or `SelfAddressedSignInReturn`** → `<BrandBar />` (with
  the telemetry status control at its end) + `<App />`.
- **`SignInRefused` or `Visit`** → `<SiteHeader nav={fromApp} />` + `<main>` wrapping the
  Importer's `<AppLanding>` introduction beside `<ConnectMenu …/>` + the
  telemetry status control + `<SiteFooter />`. A launch that failed and landed
  back here is handed to the `ConnectMenu` as its `arrivalProblem`.

`smartAppTelemetry` in `src/config.ts` names the app's Sentry project through
the `VITE_SENTRY_DSN_IMPORTER_WEB` build variable (see `.env.example`).

The decision is **latched on mount** inside `SmartAppRoot`; the shell's
[`smart-app-root.test.tsx`](../../slices/smart-app-react/src/smart-app-root.test.tsx)
pins it along with the rest of the shell's behaviour.

The `source`-only export (`"exports": { ".": { "source": "…" } }`) has no
`default` condition — no lib build ships. A future aggregator shell resolves the
workspace `source` condition at bundle time.

## Testing

- The auth wiring in isolation — prefix derivation, the relative/absolute split,
  and that an absent token sets no header — is
  [`fhir-r4-react`'s `smart-runtime.test.ts`](../../slices/fhir/fhir-r4-react/src/smart/smart-runtime.test.ts).
- The import flow's own semantics — zero writes to reach the import plan,
  one transaction, `meta.source` on every written resource, a refused
  transaction keeping the plan, cancel — are
  [`importer-react`'s `importer-screen.test.tsx`](../../slices/importer/importer-react/src/importer-screen.test.tsx).
- `routes/import/-route.test.tsx` — that a screen which throws shows the
  error view as an `h2` under the page's `h1`, and that the error is
  reported (`Sentry.captureException`).
- `app-root.test.tsx` — that `AppRoot` mounts the shared shell as the Importer
  (the landing `h1` is `APP_DESCRIPTIONS.importer.name`). The chrome gate itself
  — every branch, the latch, the `ConnectMenu` wiring, the launch-failure
  banner, the one shared `QueryClient` — is tested once, in `smart-app-react`'s
  `smart-app-root.test.tsx`.
- `app.test.tsx` — the whole tree over a recording stub transport, through the
  real `buildSmartRouterContext`. It walks a synthesized HAR (built with
  `web-trace-core`'s `emitHar` + `test-helpers`, the established pattern —
  don't reach into `har-importer-core`'s fixture) from pick to the import plan to Import,
  and asserts what only this layer can see: every read **and every write** is
  addressed to the FHIR base and carries `Bearer …`, and the resource types
  written are exactly the ones `config.ts`'s scope string covers. Also pins the
  tabs, over a browser history at a test basepath: the bare path opens
  `/import` in its place in history, `/anonymize` opens Anonymize, a path no
  tab names shows the not-found card with no tab current, switching
  tabs unmounts the other surface (and the subtitle and address bar follow), a
  query's results survive a switch and back, and the Anonymize tab reaches a
  download from a picked HAR with **zero writes** on the wire.
- `app-root-routing.test.tsx` — the real root, app and router over the address
  bar, with `authorization-core`'s token exchange stubbed: the callback URL is left alone
  until the exchange completes, then the page opens on `/import`.

### Manual testing in the browser

`audit.html` is a second HTML entry for the dev server only. The build reads
`index.html` alone, so it never ships. Under `vp dev` it opens at
`/audit.html` and mounts the real `ImporterApp` at `/import` over a stub FHIR
server held in the page (`src/audit-server.ts`, a fork of `importer-react`'s
`screen-server.test-helpers.ts`). Nothing leaves the browser, and a reload
starts from nothing. It reads `window.importerAudit` once, as its script
starts, so set that first (a Playwright init script, for example) to
configure it:

- `stored`: resources the server starts with.
- `failWriteMatching`: a write whose URL contains this string fails.
- `holdTransactions`: transactions wait until `releaseTransactions()` is called.
- `holdSearches`: searches never answer.
- `held()`: everything written since the page loaded.

The in-browser demo epic (#1777) replaces this with a shared server that every
SMART app can open.

## References

- [fhir slice AGENTS.md](../../slices/fhir/AGENTS.md) — the shared SMART runtime
  this app imports (`fhir-r4-react/smart`), and the auth-critical properties it
  must keep.
- [importer-react AGENTS.md](../../slices/importer/importer-react/AGENTS.md) —
  the screen this app mounts, and its traps.
- [importer slice AGENTS.md](../../slices/importer/AGENTS.md) — the
  opt-in seam between reading files and writing them.
- [Apps Explanation](../../docs/Apps/Explanation.md) — how a first-party app is
  registered and launched from the published site, and how the debug-only `-dev`
  rows work.
- [apps/AGENTS.md](../../AGENTS.md) — the rules every app follows.
