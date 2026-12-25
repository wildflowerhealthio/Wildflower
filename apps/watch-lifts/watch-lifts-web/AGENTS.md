# AGENTS.md — apps/watch-lifts/watch-lifts-web

The settings page of the [WatchLifts](../watch-lifts-watchapp/README.md) Pebble
watchapp. It is a SMART-on-FHIR app served from its own origin on GitHub Pages
(<https://watch-lifts.wildflowerhealth.io/>). The Pebble phone app opens it; the
user signs in to the FHIR server the lifters' Strength records are on, chooses
who is lifting, one person or two, and sends the workout each is due. A table
of every person's weight at every exercise, typed by hand, is one press away
for a lifter who is not signing in.

`apps/fhir-sync-pebble/fhir-sync-pebble-web` is the template for the shape
(`SmartAppRoot`, a relative `base`, one `index.html` entry, a build into the
package's own `dist/`, `return_to` kept across the sign-in). What differs is
below.

## Layout

- `main.tsx` — restores a GitHub Pages 404 redirect, keeps what the page was
  opened with before the sign-in navigates away (`return_to` in
  `pebble-configuration`'s `ReturnTargetStore`, the weights in
  `opened-weights-store.ts`, both over `sessionStorage`), and mounts `AppRoot`
  with them (`PageInputs`).
- `app-root.tsx` — `SmartAppRoot` as `watchLifts` around `App`, under a line
  that swaps it for the weights table (`WeightsPage`). The shell stays
  mounted, hidden, under the table: it reads the sign-in's return out of the
  URL once.
- `app.tsx` — completes the handshake under `SmartHandshakeGate`, which
  provides the runtime every read runs on (`useRunSmart`). There is no router:
  nothing here reads a route context.
- `session-page.tsx` — the page past the sign-in: the lifter choice, or a
  refusal banner for a foreign `return_to`.
- `lifter-choice.tsx` — the server's patients (`fetchPatientPage`, a page at a
  time) as checkboxes, at most `LiftingSession.MAX_LIFTERS` chosen, starting
  from the choice last made on this device (`chosen-lifters-store.ts`, patient
  ids in `localStorage`).
- `session-to-send.tsx` — reads each chosen lifter's training record
  (`strength-record`'s `readTrainingRecord`), makes the workout due
  (`WorkoutDue.make`), shows each (`lifter-workout.tsx`), says what cannot be
  sent, and offers a send per session `WorkoutDue.sessionsOf` returns.
- `weights-page.tsx` — the table, one row per exercise and one column per
  person, each cell a text input labelled with its person and exercise; or,
  for a foreign `return_to`, a refusal banner and no save.
- `config.ts` — the SMART registration (`WATCH_LIFTS_SCOPE`, the client ids),
  the storage keys and the telemetry target.
- The decisions live in [`watch-lifts-core-js`](../AGENTS.md)
  (`LiftingSession`, `WorkoutDue`, `SessionHandoff`, `LiftSettings`, `Lifts`),
  the [`strength` slice](../../../slices/strength/AGENTS.md)
  (`PlannedWorkout.make`, `readTrainingRecord`) and
  [`pebble-configuration`](../../../global/pebble/pebble-configuration/README.md)
  (`ReturnTarget`, `ReturnTargetStore`). The app reads and renders.

Each component has its own CSS module, BEM-named: the block is the file's name,
read as `styles['block__element']`.

The npm package is `watch-lifts-web`, and its slug is `watch-lifts`
(`APP_SLUGS.watchLifts`); its landing copy is `APP_DESCRIPTIONS.watchLifts`.
The OAuth `client_id` is `41525769337d543d1206bfcca47f2e99`
(`36d72f27a60c98d9fbda9f8f7f1476dc` in a vite dev build).

## Standalone only

No EHR launches it and there is no homescreen tile, so no `apps-rust`
registration, production or dev. The page is only ever opened from the Pebble
phone app, so the root URL is the SMART sign-in: `SmartAppRoot`'s standalone
branch renders the app's `AppLanding` beside the `ConnectMenu`. The OAuth
callback lands back on the same `index.html`, where the launched branch mounts
`App`.

## What the page shows

Once every chosen lifter's record is read, per lifter:

- **A workout their record plans**: the lifter's name and the day's label,
  then each exercise with its load and sets × reps.
- **No program** (no active request, or the program they instantiate is not
  on the server): says so and links to Strength to start one.
- **An exercise of the day with no active request, or several**: names each
  ("Bench Press has no current weight", "Squat has 2 current weights") and
  links to Strength to start the program again.
- **Some of the record could not be read**: a banner over that lifter's
  workout, since the day due may be wrong.
- **A failed read**: the failure, and no send until it reads.

Then, above the buttons, when two lifters are due different workouts, a line
saying so. The buttons are the sessions that can be sent:

- Every chosen lifter planned, on the same workout: one **Send to watch**.
- Otherwise one **Send (name)'s workout only** per planned lifter. Two lifters
  due different workouts are never sent one lifter's day for both.

## The Pebble configuration handoff

1. The watchapp's PebbleKit JS opens the page with the current weights as
   `?weights=<JSON>` (`PhoneSettings.configurationUrl`), and the phone app
   adds `return_to`. `main.tsx` keeps both in `sessionStorage`, because the
   sign-in leaves for the server's authorize page and the callback comes back
   without them.
2. A send navigates to the return target with `SessionHandoff.toJson` appended
   (`ReturnTarget.handoffUrl`): the weights the page was opened with and the
   session beside them. The watchapp's PebbleKit JS decodes the weights and
   passes the session over.
3. The table's Save checks the whole table against `LiftSettings.Schema` and
   navigates to the return target with `LiftSettings.toJson(weights)` appended.

## Traps

- **`return_to` is allow-listed.** Only the `pebblejs:` scheme and loopback
  `http(s)` (the `pebble` tool's emulator configuration server) decode as a
  `ReturnTarget`. Anything else shows a refusal and offers no send or save.
- **The lifters are chosen on this page, not by the server.** The scopes are
  `system/`, so the grant carries no patient and one sign-in reads both
  lifters' records; the page lists every patient the token can search.
- **Not every SMART server will grant `system/` scopes here.** A Wildflower
  server does; many third-party servers grant `system/` only to backend
  services. Say "a Wildflower server, or one that grants `system/` scopes to
  a signed-in user", never "any FHIR server", in user-facing copy.
- **No sign-in is kept.** No `offline_access`, and the token never leaves the
  page: the session handed to the watch carries no token. What is kept on the
  device is the last choice of lifters, as patient ids.
- **The patient list is read strictly**, through `fhir-r4`'s `Patient` schema
  (`fetchPatientPage`), as Strength's picker reads it: an entry it cannot
  decode is left out of the list.
- **A cell of the table is text until Save.** The inputs are `type="text"`
  with `inputMode="numeric"`, so a half-typed value is never rewritten. Save
  reads only digits as a number; anything else, a decimal included, fails the
  Schema, and the banner names every failing cell.
- **Weights that are missing or not the settings fall back to the defaults**
  without a message: the PebbleKit JS only ever writes valid settings.

## Scopes

`src/config.ts` requests

```text
openid fhirUser system/Patient.rs system/PlanDefinition.rs system/ServiceRequest.rs system/Procedure.rs system/Observation.rs
```

the read half of Strength's scopes, without its `launch`: the page reads each
lifter's training record as Strength does and writes nothing, and no EHR
launches it. That string is what the page's OAuth client (the authorization
server migration `0052_seed_watch_lifts_client`) and the debug-only dev client
(`seed_dev_app_clients` in `authorization-server-rust/src/seeding.rs`) allow,
exactly; a test there reads `src/config.ts` and pins both clients to it.

## Development

`vp run -F @wildflowerhealthio/watch-lifts-web dev` serves on the port
`dev-app-ports.json` pins for `watch-lifts-dev` (5197), whose debug-only
client registers `http://localhost:5197/` as its redirect. Open the root and
connect; append `?return_to=http://localhost:<port>/` to try the handoff
without a phone. For `pebble emu-app-config` against it, point
`CONFIGURATION_URL` in
`apps/watch-lifts/watch-lifts-watchapp/pkjs/src/index.ts` at the dev server.

`vp test` for this package needs the workspace-local binary
(`node_modules/.bin/vp`) — the global `vp`'s bundled vitest cannot resolve
jsdom.

## Testing

- `session-page.test.tsx` — the page over a stub FHIR server holding lifters'
  records built through `strength-core`'s `make`s
  (`lifters-server.test-helpers.ts`), read through the real
  `readTrainingRecord` on the real `smartRuntimeFor`: choosing two lifters,
  the workouts shown, what a send hands back, the remembered choice, and each
  case that cannot be sent.
- `app.test.tsx` — `App` over a stubbed handshake: the connecting state, and
  the sign-in's return opening the page on the server it named.
- `app-root.test.tsx` — that `AppRoot` mounts the shared shell as WatchLifts,
  reporting to its own Sentry project, mounts the app on a sign-in's return,
  and keeps the weights table one press away.
- `main.test.tsx` — the Pages 404 redirect is completed before anything reads
  the URL, and the weights and `return_to` are kept for after the sign-in.
- `weights-page.test.tsx` — the table and its save.

## References

- [apps/watch-lifts/watch-lifts-watchapp README](../watch-lifts-watchapp/README.md) — the watchapp and the
  settings hand-off
- [apps/watch-lifts AGENTS.md](../AGENTS.md) — the umbrella, and the core
- [slices/strength AGENTS.md](../../../slices/strength/AGENTS.md) — the lifting resources and the
  record's reads
- [apps/fhir-sync-pebble/fhir-sync-pebble-web AGENTS.md](../../fhir-sync-pebble/fhir-sync-pebble-web/AGENTS.md) —
  the template app
- [slices/smart-app-react/AGENTS.md](../../../slices/smart-app-react/AGENTS.md) — the shell this app
  boots through
- [apps/wildflower-site AGENTS.md](../../wildflower-site/AGENTS.md) — how the sites are
  published
