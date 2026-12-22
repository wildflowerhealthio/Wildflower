# AGENTS.md — slices/

Vertical product slices. Each slice owns a feature end-to-end (HTTP API, store, UI adapters) and is layered into a pure core plus optional platform adapters.

## Slice Layout

Every slice is a `<name>-core` (usually) plus optional platform adapters. The suffix names the target:

```text
slices/<name>/
├── <name>-core            # Pure logic: schemas, HttpApi definitions, business rules (no DOM/fs/platform imports)
├── <name>-react           # Browser UI adapter — the dominant web adapter
├── <name>-rust            # Native/server Rust adapter (crate `wildflowerhealthio-<name>`)
├── <name>-tauri           # Tauri host adapter (Rust side; crate `wildflowerhealthio-<name>-tauri`)
├── <name>-tauri-js        # Tauri host adapter (TS side; `-tauri-react` if it renders React)
├── <name>-node            # Node.js adapter
└── <name>-web             # Browser (non-React) adapter — currently only telemetry
```

Each npm package is named `@wildflowerhealthio/<folder>` (`@wildflowerhealthio/fhir-r4-react`), and each Rust crate `wildflowerhealthio-` + its folder's name without `-rust` (`scopes/scopes-rust` is the crate `wildflowerhealthio-scopes`; see [apps/AGENTS.md](../apps/AGENTS.md#names)). Everything else, prose included, uses the folder name.

Slices may also carry slice-specific packages (e.g. `fhir-r4` / `fhir-r4-react` under `fhir`, the `*-source` packages under `http-extraction`).

A slice of one package is not a folder: the package sits directly in `slices/`, as `slices/<package>/`, and keeps its own name and layer suffix. Its AGENTS.md (if any) is the package's. When a second package joins it, it becomes a `slices/<name>/` folder again.

Current slices: `anonymizer`, `authorization`, `branding`, `browser-sniffer`, `file-formats`, `fhir`, `http-extraction`, `importer`, `in-process-fhir`, `medication`, `scopes`, `shared-structures`, `synthetic-data`, `telemetry`, `walkthrough`. Lone packages: `fhir-sync-pebble-core`, `navigation-core`, `ohif-server-rust`, `persistence-rust`, `rathole-settings-rust`, `smart-app-core`, `smart-app-react`, `web-trace-core`. Verify with `ls slices/` — this list can go stale.

The databases, the request log and the launcher's apps are not slices: each was used by the launcher alone in TypeScript and by the host alone in Rust, so their TypeScript packages live in `apps/launcher/` (`databases/`, `request-log/`, `apps-core-js`, `apps-react`) and the first two's crates in `apps/host/wildflower-server/` — see [apps/AGENTS.md](../apps/AGENTS.md#what-folds-in). The same folder holds the Rust halves of slices whose TypeScript other products share: `authorization-server-rust` and `token-revocation-rust` (from `authorization`), `fhir-r4-rust` (from `fhir`) and `tunnel-rust`, whose settings the relay shares as `slices/rathole-settings-rust`. The Recorder is not a slice either: the host is its only consumer in both languages, so all of it lives in [`apps/host/recorder/`](../apps/host/recorder/AGENTS.md). The dev servers' ports, `dev-app-ports.json`, sit at the repo root.

`http-extraction` owns the abstract fundamentals of extracting entities from HTTP traffic (`HttpResponseKind` / `Extraction` / `UrlMatch` / `Specificity`) plus per-source packages (`fhir-r4-source`, `rexall-be-well-source`, `shoppers-drugmart-source`) — see [http-extraction/AGENTS.md](./http-extraction/AGENTS.md). `importer` — the per-file-format import pipelines — builds on it without owning it: it runs the vocabulary over uploaded `.har` archives, previewing extracted FHIR resources it can then opt-in persist — see [importer/AGENTS.md](./importer/AGENTS.md). The importer slice holds the fundamentals and format bindings the Synthetic Data Loader also runs, and the core, shell and format screens the Importer app mounts; the anonymizer it pairs with is its own slice, `anonymizer` — see [anonymizer/AGENTS.md](./anonymizer/AGENTS.md). The app itself is [`apps/importer-web`](../apps/importer-web/AGENTS.md).

`in-process-fhir` is a FHIR R4 server that runs in the caller's process, standing in for HFS in demos, dev entries and tests, and the helpers tests drive it with — see [in-process-fhir/AGENTS.md](./in-process-fhir/AGENTS.md).

`medication` is the shared base of a patient's medication list — see [medication/AGENTS.md](./medication/AGENTS.md). Its `medication-core` holds the shared name-matching fundamentals (the minimal `Medication` type, name normalization, containment scoring) plus, behind the `medication-core/fhir` subpath, the FHIR R4 `MedicationRequest` adapters that build those values, which Plots reads too, and `medication-calendar-core` the fill-date arithmetic. Two features build on it, neither owning the base, and live with the medications app in `apps/medications` — see [apps/medications/AGENTS.md](../apps/medications/AGENTS.md): `medication-sponsorship-*` matches against patient-support program lists, and `medication-interaction-*` against the DDInter drug-interaction database.

`plots` is what more than one app draws charts with: the plot vocabulary and the
figures shared over it — see [plots/AGENTS.md](./plots/AGENTS.md). The Plots app,
which plots a patient's own observations and medications on one time axis, and
the packages only it uses live in `apps/plots` — see
[apps/plots/AGENTS.md](../apps/plots/AGENTS.md). Like
`http-extraction`, it layers a domain-free vocabulary under per-domain packages:
`plots-fundamentals` holds the plot vocabulary and chart math (point and
level series, value axes, the crosshair), `plots-observations` reads FHIR
`Observation`s into it, `plots-medications` reads `medication-core`'s
dose regimens into it, and `plots-core-js` assembles the sources with the
catalogue, range presets and the URL codec a shared link round-trips through —
all pure functions, property-tested without a DOM. `plots-react` draws
the fundamentals' series with Observable Plot, importing no domain package.

`patients-react` is the controls a page chooses patients with: pick one, or
none, and tick several, over patients the page itself reads — see
[patients-react/AGENTS.md](./patients-react/AGENTS.md).

The Assistant is not a slice either: a chat with Claude over a patient's
record, it lives in `apps/assistant` — see
[apps/assistant/AGENTS.md](../apps/assistant/AGENTS.md).

FHIR Sync for Pebble's watchapp and settings page live in
`apps/fhir-sync-pebble` — see
[apps/fhir-sync-pebble/AGENTS.md](../apps/fhir-sync-pebble/AGENTS.md). Their
pure core, `fhir-sync-pebble-core`, is a slice here, because the
`synthetic-data` slice's Pebble generator writes through it too: the patients the page
lists, the settings the watch receives, and the phone's decoding of the
watch's data, as pure functions.

WatchLifts is not a slice either: the watchapp, its settings page and their
pure core live together in `apps/watch-lifts` — see
[apps/watch-lifts/AGENTS.md](../apps/watch-lifts/AGENTS.md). Its
`watch-lifts-core-js` is the exercises, people and default weights the watch
mirrors, the weights as the page edits them, and the phone's decoding, storage
and message to the watch, as pure functions.

The request log is not a slice: it keeps each forwarded request the server
served through the tunnel.
`request-log-rust` (in `apps/host/wildflower-server/`) owns the
`logged_requests` table in `wildflower.sqlite`: the server's forwarded-request
layer reports each request on `RequestLog::forwarded_request_tx`, a writer task
records them in batches, trimmed to a row cap per caller class, and a sweep
drops rows past 30 days. It serves the log at `GET /requests` and
`GET /requests/callers`, gated by `wildflower/RequestLog.r`.
`request-log-core-js` (in `apps/launcher/request-log/`) is that API as an
`HttpApi` and its client; `request-log-react` is the `/settings/requests` page:
the recent-activity card, the filtered log and its CSV export.

`synthetic-data` is the tooling for synthetic health data — see
[synthetic-data/AGENTS.md](./synthetic-data/AGENTS.md). Like Plots, it
layers a source-free base under per-source packages:
`synthetic-data-fundamentals` holds three roles as sub-entries: the story model
(`/story`: people, prescriptions, lab draws, every date relative to one as-of
date), deterministic values (`/seeding`, hashed with `kitchen-sink`'s FNV-1a and
`fmix64` over `fhir-r4`'s id fold), and Chrome capture defaults (`/chrome-har`,
on `http-archive`'s format and DevTools vocabulary); a
source's generator is a `synthetic-data-<source>` package on top of it that
writes a story as the files that source produces, proven through the real
importer (`synthetic-data-rexall-be-well` writes a letsbewell.ca session HAR,
`synthetic-data-shoppers-drugmart` a mypharmacy.shoppersdrugmart.ca one, and
`synthetic-data-lifelabs` the resources a LifeLabs report imports as, and
`synthetic-data-fhir-sync-pebble` the Observations a Pebble watch syncs, and
`synthetic-data-dicom` a de-identified image re-identified as a person);
`synthetic-data-core-js` assembles their importer output as a `Snapshot`: its
entries' files and an `index.json` header, and reads them back;
`synthetic-data-published-snapshot` fetches the published one, for the Synthetic
Data Loader (`apps/synthetic-data`) and as the seed of an in-browser demo.
The stories themselves live in `wildflowerhealthio/synthetic-data`.

Strength is not a slice: a person's strength-training plan, its screens
and the SMART app around them live together in `apps/strength` — see
[apps/strength/AGENTS.md](../apps/strength/AGENTS.md). Its `strength-core-js` is
the plan as FHIR R4 resources (a `PlanDefinition`, the `ServiceRequest` the
lifter works at per exercise, a `Procedure` per workout and an `Observation`
per set) and the increment / hold / deload decision over completed workouts,
as pure functions; its `strength-record` reads a lifter's record off a FHIR
server into those types. Two products build on it: Strength, whose screens
(`strength-react`) and SMART app live in `apps/strength` — see
[apps/strength/AGENTS.md](../apps/strength/AGENTS.md), which documents the
slice too — and WatchLifts' settings page
([apps/watch-lifts](../apps/watch-lifts/AGENTS.md)), which reads the workout
due and sends it to the watch.

`derivation` is derived data: values a rule works out of a person's own
record, such as the sleep of each day from a Pebble's sleep spans, stored
beside it as Observations, each with the Provenance of what it was worked out
from — see [derivation/AGENTS.md](./derivation/AGENTS.md). Its
`derivation-core` is the rules, the plan of what is out of date and the
transaction that writes it, as pure functions; its `derivation-react` reads a
patient's record through a SMART client, makes the plan and writes it, and
offers Generate in a notice an app mounts.

The host is not a slice either: the Tauri host app, the server it runs and the
install's list of servers live together in `apps/host` — see
[apps/host/AGENTS.md](../apps/host/AGENTS.md). `wildflower-server-rust`'s
`set_up` composes every server slice into one API and opens the tunnel
listener, its only listener, and `WildflowerServer::serve` serves the API on it
until its shutdown token is cancelled — see
[apps/host/wildflower-server/wildflower-server-rust/AGENTS.md](../apps/host/wildflower-server/wildflower-server-rust/AGENTS.md).
It has no `tauri` dependency; the host passes its native adapters in as trait
objects, and watches the server through host-owned observer channels.

`apps/host/servers` is the install's list of servers — see
[apps/host/servers/AGENTS.md](../apps/host/servers/AGENTS.md). `servers-rust` holds a
`ServerRecord` per server, identified by its domain
(`<tunnel name>.<relay domain>`), in `<data root>/servers.json` behind the
`ServerRegistry` port; the file is versioned, replaced atomically, and the
only place a server's tunnel token is written in full. It also enrols a
server: for a Wildflower relay, official or self-hosted, its
`GET /rathole` is fetched and checked, and a `GET /me` signed with the token
confirms the tunnel before the record is written; a rathole server, with
no Wildflower relay site, is entered as its settings, which get the same
checks. A relay's identity (its dial address and noise key) is pinned when
the server is added, and re-entering a token refuses a relay that presents
another. Each server runs as a `ServerUnit`, one unit on the Tauri host's
unit runner (`apps/host/unit-runner/tauri-unit-runner-rust`), keyed by its domain: the host
pushes every record with its run policy and a factory that builds a fresh
unit for each run, and the unit reports its health as its detail.
`servers-rust` also decides what the host notifies: the per-caller request
notifications and each new stop of a server's run. `servers-tauri` is
the host side: it pushes the servers to `TauriUnitRunner`, emits each server's
status to the base as the `server-status` event, posts the notifications,
and holds the base's commands (list, add, re-enter credentials, set the run
policy, update, remove), which write the registry and then push. See the
[Server Runs Explanation](../apps/host/servers/docs/Server%20Runs%20Explanation.md). The base itself, the UI the Tauri host's webview mounts,
is `servers-react`'s: `BaseGate`, its own telemetry
consent, then its routes, which `host-app` composes into its router, the
server list and Host Settings among them, which reach the host
only through `servers-core-js`'s Tauri commands (plain `invoke`, answers
decoded by Effect Schema) and the `server-status` event, never the
effect-messaging bridge.

`smart-app-react` is the Wildflower chrome a first-party SMART app boots through (`SmartAppRoot`, the launch-page entry, `ConnectMenu` and the `ConnectProvider` that runs its sign-ins) — see [smart-app-react/AGENTS.md](./smart-app-react/AGENTS.md). It joins `fhir`'s SMART primitives to `branding`'s chrome, so neither of those depends on the other.

`smart-app-core` is what `ConnectMenu` offers as pure data (the Official Wildflower Relay entry, the server preset groups per connect target, what an entry names or why it names none, the menu's copy), with no React and no DOM, so `apps/server-docs-web`, which is not React, offers the same connect choices.

`web-trace-core` records a browsing session as FHIR `DocumentReference`s and exports a redacting HAR — see [web-trace-core/AGENTS.md](./web-trace-core/AGENTS.md). It sits below the HAR packages (`http-archive`, `har-importer-core`, `recorder-core-js`, `har-anonymizer-core`), which is why it stands on its own rather than as a package inside any of them.

## Rules

- **`<name>-core` is the pure layer** — no DOM, no Node `fs`, no platform-specific imports
- **Platform adapters depend on `-core`, never the reverse**
- **Slices don't depend on `apps/`**, not even from their tests. This and the two rules above are checked by `scripts/package-graph.test.ts` — see the [Package Graph Rules Explanation](../docs/Dependencies/Package%20Graph%20Rules%20Explanation.md).
- **Compose `HttpApi` groups across slices via the phantom-id bridge pattern** — see [HttpApi Composition How-To](../docs/Effect/HttpApi%20Composition%20How-To.md)
- **Don't use `topLevel: true` on multiple `HttpApiGroup`s under the same `HttpApi`** — name collision in the generated client. See [HttpApi Composition How-To](../docs/Effect/HttpApi%20Composition%20How-To.md).
- **In a `<name>-react` route file, annotate `useRouteContext`'s `select`.** A slice type-checks both standalone (`vp run --filter <slice> check`) and mounted under `apps/launcher/launcher-web`. Standalone there is no registered Router, so `RegisteredRouter` falls back to `AnyRouter` and a bare `Route.useRouteContext()` / `useRouteContext()` widens to `any` (`no-unsafe-assignment` under oxlint). Fix without a cast: give the slice its own structural `RouterContext` (`BaseRouterContext.RouterContextWith<…>`, re-declared per slice — never imported from the app), and read context through an annotated select, e.g. `useRouteContext({ from: '__root__', select: (context: RouterContext) => context.runAuthed })`. `Route.useParams()` needs no annotation (params come from the route's own path). See `slices/fhir/fhir-r4-react/src/queries/use-run-authed.ts` for the pattern.

## References

- [HttpApi Composition How-To](../docs/Effect/HttpApi%20Composition%20How-To.md) — Phantom-id bridge, `*ApiHandlersFor<ParentId>()`, `topLevel` collision
- [Effect Patterns Reference](../docs/Effect/Patterns%20Reference.md) — Tag/Layer wiring used inside slice cores
- [Bridge Explanation](../docs/Messaging/Bridge%20Explanation.md) — The webview ↔ host bridge slices declare messages on (`<name>-core/src/bridge.ts`); see the [Wire Pinning How-To](../docs/Messaging/Wire%20Pinning%20How-To.md) when a message crosses TS ⇄ Rust
