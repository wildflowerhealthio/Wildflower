# AGENTS.md — apps/watch-lifts

**WatchLifts**: a Pebble watchapp for a barbell program. The watchapp itself,
C for the watch and PebbleKit JS for the phone, is
[`watch-lifts-watchapp`](./watch-lifts-watchapp/README.md); its settings page
is [`watch-lifts-web`](./watch-lifts-web/AGENTS.md). The package beside them,
`watch-lifts-core-js`, holds what the page sends, the session made from each
lifter's Strength record and the table of weights, and what the PebbleKit JS
does with what the page saves.

## Packages

- `watch-lifts-watchapp` — the Pebble app: its `package.json` is the Pebble
  manifest, with the PebbleKit JS build in `pkjs/` (`watch-lifts-pkjs`) and
  the host-side C tests in `test/` (`watch-lifts-test`).
- `watch-lifts-web` — the settings page, published at
  <https://watch-lifts.wildflowerhealth.io/>.
- `watch-lifts-core-js` — the pure layer.
  Namespace modules, all re-exported from the package index. For the settings
  page: `LiftSettings` (the weights as an Effect Schema, whole pounds from 0
  to 999, a row per person and a weight per exercise; `toJson`, `fromJson` and
  `DEFAULT`); `LiftingSession` (one or two lifters, each with the workout due
  on their record: the patient id and display name, the program's canonical
  url, the day's label, and per exercise its id, name, load with its UCUM
  unit, sets, reps, the id of the active `ServiceRequest` and the consecutive
  failures at it; `lifterOf` makes a lifter from `strength-core`'s
  `PlannedWorkout`, `isSameWorkout` compares two); `WorkoutDue` (what one
  lifter's record says: `Planned`, `NoProgram` or `ExercisesNotRequestedOnce`,
  made by `make` through `PlannedWorkout.make`; `sessionsOf` is which sessions
  the chosen lifters can be sent as); and `SessionHandoff` (the JSON a send
  hands back: the weights with the session beside them). For the PebbleKit JS, also exported alone as
  `watch-lifts-core-js/pkjs`: `Lifts` (the exercises, the people and the default
  weights, mirroring the watch's `src/c/state.c`) and `PhoneSettings` (the
  page's `webviewclosed` response decoded, the weights kept in `localStorage`,
  the page's URL pre-filled with them, and the watch's `Weights` message). No
  DOM, no React, no platform imports.

Where the page may hand the weights back to (`ReturnTarget`) and the
`webviewclosed` response's decoding (`decodeWebviewResponse`, which
`PhoneSettings.decodeResponse` builds on) are
[`pebble-configuration`](../../global/pebble/pebble-configuration/README.md)'s,
generic over the settings.

## Rules

- **A session holds what finds the workout again.** Beside what the watch
  draws, each lifter carries their patient id, the program's url and the
  day's label, and each exercise the id of the `ServiceRequest` its sets are
  performed against: what writing the finished workout back checks the record
  against. The session is plain JSON values, never a FHIR resource.
- **The lifters of one session lift the same workout.** `WorkoutDue.sessionsOf`
  puts two lifters in one session only when their records plan the same day
  label running the same exercises in the same order
  (`LiftingSession.isSameWorkout`); otherwise each planned lifter is offered
  alone. No lifter is sent a day their record does not plan next.
- **A hand-off with a session still decodes as the weights.**
  `SessionHandoff.toJson` is `LiftSettings.toJson` with a `session` field, and
  `PhoneSettings.decodeResponse` requires `weights` and reads nothing else, so
  the PebbleKit JS takes the weights and passes the session over;
  `session-handoff.test.ts` round-trips generated hand-offs through it.

- **`LiftSettings.toJson` is external contract, both ways.** The PebbleKit JS
  opens the page with it in the `weights` query parameter
  (`PhoneSettings.configurationUrl`), and the page hands the same shape back,
  which `PhoneSettings.decodeResponse` parses. `LiftSettings.Schema` is pinned
  to `PhoneSettings.Settings`, so a field changed on one and not the other
  fails to compile, and `phone-settings.test.ts` round-trips generated weights
  through both.
- **`Lifts` mirrors the watch.** The exercises, people and default weights are
  `state.c`'s, in its order; the app's `test/state.test.ts` checks them against
  it. Changing one side alone labels or places every weight wrongly.
- **The wire layout is shared with the watch's C.** `PhoneSettings.toWatchMessage`
  writes 20 bytes, uint16 little-endian, person-major, which
  `weights_wire_decode` (`watch-lifts-watchapp/src/c/weights-wire.c`) reads; the
  app's `test/weights-wire.test.ts` round-trips one through the other.
- **The `pkjs` entry runs on ES5.** The phone's PebbleKit JS runtime is ES5,
  so nothing reachable from `src/pkjs.ts` may import Effect or any other
  module needing ES2015, or call an ES2015 method; its modules import nothing
  from the rest of the package, not even types, and decode with hand-written
  checks in place of Schemas. The watchapp's build type-checks them against
  ES5's library and fails on a violation. The session modules
  (`lifting-session.ts`, `workout-due.ts`, `session-handoff.ts`) use Effect
  and `strength-core`, so nothing under `pkjs.ts` imports them.

## References

- [Architecture / slice layering](../../slices/AGENTS.md)
- [watch-lifts-watchapp README](./watch-lifts-watchapp/README.md) — the watchapp, the settings hand-off and the wire
- [apps/fhir-sync-pebble](../fhir-sync-pebble/AGENTS.md) — the same pattern
- [slices/strength](../../slices/strength/AGENTS.md) — the lifting resources a session is made from, and the reads of a lifter's record
- [Property Testing Reference](../../docs/Testing/Property%20Testing%20Reference.md)
