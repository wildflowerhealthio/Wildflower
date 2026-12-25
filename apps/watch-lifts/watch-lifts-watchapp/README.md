# watch-lifts-watchapp

WatchLifts, a Pebble watchapp for a barbell program: it shows the session the
phone sends, the one or two lifters sharing a bar and, at each exercise, the
load and the sets and reps each is asked for. It is C for the watch and
PebbleKit JS for the phone, which opens the settings page and sends the watch
the session it saves. Entering sets on the wrist is designed in
[Watch Session Explanation](../docs/Watch%20Session%20Explanation.md) and not
built.

## Building & running

```sh
pebble build                            # build for all targetPlatforms
pebble install --emulator emery         # install on the emery emulator
pebble emu-app-config --emulator emery  # open the settings page for the emulator
pebble install --phone <ip>             # install to a paired phone
```

`pebble build` first runs `vp pack` in `pkjs/` (the wscript does, through
[`pebble-pkjs`](../../../global/pebble/pebble-pkjs/README.md)'s waf helpers),
which bundles the PebbleKit JS into `src/pkjs/index.js`, the one file the SDK
packs (gitignored). It runs the repository's `node_modules/.bin/vp`, so
`vp install` must have run (without it, a `vp` on the `PATH`), and Node must be
on the `PATH`. To build the bundle alone, `vp run -F @wildflowerhealthio/watch-lifts-pkjs build`.

## On the watch

One window, with the title bar above and the heart-rate and clock bar below
(`src/c/windows/session-window.c`):

- **No session yet**, while the watch holds none: "Open WatchLifts' settings
  on the phone and send today's session."
- **Session received**: the lifters as the title ("Ruth and Chloe"), their
  names heading two columns, and each exercise with its sets x reps and each
  lifter's load under their name. Where the lifters are asked for different
  sets x reps, each follows its load ("85 1x5"); a lifter whose planned workout
  lacks the exercise has a dash. The unit and bar ("lb, 45 bar") stay under the
  list. Up and Down scroll an exercise at a time when the list is longer than
  the screen, and the foot then says which are shown ("1-3 of 5"). Select
  does nothing. A lifter alone has no column heads.

A title wider than the bar drops from Gothic 28 bold to Gothic 24 bold, then
ends in an ellipsis; the column heads hold the names whole. The words are
`src/c/session-text.c`'s, which also words what goes on each end of the bar
(`session_text_format_per_side`: "7.5/side" from the session's own bar and
unit, and "less than the bar" for a load lighter than it), for the exercise
screen to come.

## Settings

The session is made on the phone, on the page at
`https://watch-lifts.wildflowerhealth.io/`: the two lifters' names and a table
of each one's weight at every exercise, in whole pounds from 0 to 999, built
from [`apps/watch-lifts/watch-lifts-web`](../watch-lifts-web/AGENTS.md). It
follows developer.repebble.com's "App Configuration (Static)", as
`apps/fhir-sync-pebble/fhir-sync-pebble-watchapp` does:

- `showConfiguration`: the PebbleKit JS (`pkjs/src/index.ts`) opens the page
  with the names and weights it keeps in its `weights` query parameter
  (`PhoneSettings.configurationUrl`): the ones last saved, or the defaults
  before any are. The phone app adds `return_to`.
- The page mints an id for the session and hands it back to `return_to` with
  the names and weights, as JSON, URI-encoded (`pebble-configuration`'s
  `ReturnTarget.handoffUrl`).
- `webviewclosed`: the PebbleKit JS decodes the response
  (`PhoneSettings.decodeResponse`), keeps it in `localStorage` and sends the
  watch the session it makes (`PhoneSettings.toSession`): both lifters at
  Squat, Bench Press, Bent Over Row and Overhead Press for 5x5 and Deadlift for
  1x5, at their weights in pounds on a 45 lb bar. An empty response means the
  page closed without saving, and changes nothing.
- `ready`: when the watchapp starts, the PebbleKit JS sends the session last
  saved again, under the same id, so a save made while the watchapp wasn't
  running still arrives. Before the page has saved it sends nothing.

The JSON in the query parameter is
`{"lifterNames":["Lifter 1","Lifter 2"],"weights":[[60,50,50,50,85],[65,55,55,45,85]]}`:
a name and a row per lifter, one weight per exercise in the order above. The
page writes it with `watch-lifts-core-js`'s `LiftSettings.toJson`; what it
hands back has `"sessionId"`, 16 hex digits, beside them
(`LiftSettings.toSavedJson`), and `PhoneSettings.decodeResponse` accepts
exactly that (see [apps/watch-lifts](../AGENTS.md)).

`localStorage` holds the same three fields. A record of weights alone, which
an earlier build kept, decodes with the default names and no session: the page
opens with those weights, and the watch is sent nothing until the page saves.
A record that doesn't decode at all is logged and overwritten with the
defaults, in `showConfiguration` and `ready` alike, so the page still opens.

The watch persists the session it receives (`state_session_arrived`, persist
key `PersistKeySession`, as its wire bytes) and reads it back at start
(`state_load`); it holds none until the phone sends one. A session with the
id of the one held changes nothing; any other replaces it, and the window
redraws as it arrives.

## Wire

One AppMessage, phone to watch, with one key, `Session`: a byte array of 206
bytes whatever the session holds, laid out in `src/c/session-wire.h`. A
version byte, the session's 8-byte id, the unit (pounds or kilograms), the bar
and the counts; then each lifter's name; then each exercise, its name and for
each lifter the load, the sets and the reps. Loads are in halves of the unit,
low byte first; names are UTF-8, NUL-padded; slots past the counts are zero.

The caps are `src/c/session.h`'s and `watch-lifts-core-js`'s `Session`'s: 2
lifters, 6 exercises, 8 sets, 99 reps, loads to 999.5, lifter names of 11
bytes and exercise names of 19. The phone encodes with
`Session.toWatchMessage`, cutting a longer name at a character, and the watch
decodes with `session_wire_decode`, which refuses another length or version, a
count or number past its cap, no lifter or exercise, a name with no NUL, and an
exercise no lifter has sets at, leaving the session held as it was. The watch
opens its inbox at `SESSION_WIRE_INBOX_SIZE`, the message's 214 bytes, over
AppMessage's guaranteed 124 as FHIR Sync for Pebble's is; it sends the phone
nothing.

`Session.make` builds a session from each lifter's planned exercises: one list
of exercises, the first lifter's in order, then any only the second has. It
refuses, by name and without rounding or converting, a bar and loads not all
in one unit, a load that is not a multiple of 0.5, and anything past a cap.

## Traps

- **Never renumber a persist key** (`state.c`): an installed watch still holds
  the old value under it. Key 1 held an earlier build's table of weights and
  is never read or reused.
- **A new message key needs a clean build.** `pebble build` updates
  `build/appinfo.json` but not `build/include/message_keys.auto.h`, so a new
  `MESSAGE_KEY_*` is "undeclared" until `pebble clean`.
- **PebbleKit JS runs ES5**, so `pkjs/` imports `watch-lifts-core-js/pkjs`, never
  the package root, which needs Effect. The build lowers the bundle to ES5
  and fails on what ES5 lacks (see
  [`pebble-pkjs`](../../../global/pebble/pebble-pkjs/README.md)).
- **The app needs a `.bss`** after the GOT, or the firmware silently refuses
  to start it (see `apps/fhir-sync-pebble/fhir-sync-pebble-watchapp`'s AGENTS.md). This app's
  zero-initialized globals, `s_session` among them, give it one;
  `arm-none-eabi-readelf -S build/emery/pebble-app.elf` should list `.bss`
  last.
- **The watch fonts have no "×".** Sets and reps are written with an "x".
- **A scroll layer's shadow covers what is under it.** The exercises' scroll
  layer hides its shadow, which would cover the last loads shown; the foot's
  "1-3 of 5" is the cue instead.

## Tests and formatting

The C the tests reach is built with the host `cc` under AddressSanitizer and
UBSan by the `watch-lifts-test` package in `test/`, with no Pebble SDK needed.
The build is `kitchen-sink/test`'s `buildHostCDriver`, which
`apps/fhir-sync-pebble/fhir-sync-pebble-watchapp` shares:

- `session-wire.test.ts` feeds `session_wire_decode` the bytes
  `watch-lifts-core-js`'s `Session.toWatchMessage` sends, through
  `session-wire-driver.c`, so the two ends of the wire are tested together:
  generated sessions round-tripped, each refusal, and the caps in `session.h`
  against `Session`'s.
- `session-text.test.ts` drives the screens' words (`session-text.c`) and the
  per-side arithmetic (`session.c`) through `session-text-driver.c`.
- `state.test.ts` runs `state.c` through `state-driver.c`: the session kept
  across a restart under persist key 2, the same session arriving again, and
  key 1 left alone. `state.c` includes `pebble.h`, so its build puts
  `test/pebble-stand-in/` on the include path: its `pebble.h` declares the
  persist calls, and the driver keeps them in memory.

The drivers take a session as its wire bytes; `session-arbitrary.ts` generates
them.

`vp test --project @wildflowerhealthio/watch-lifts-pkjs` runs the PebbleKit JS over stand-ins for
the PebbleKit JS globals (`pkjs/index.test.ts`). Run the C ones with
`vp test --project @wildflowerhealthio/watch-lifts-test`; the root `vp test` includes both.
`test/` and `pkjs/` are separate packages because this `package.json` is also
the Pebble manifest, and `pebble build` runs `npm install` if it lists any
dependencies.

C is formatted with clang-format (`.clang-format`, set up to match the repo's
Prettier-style TypeScript formatting). Its output moves between releases, so
install the version `.github/workflows/ci-pebble.yml` pins, with
`pipx install clang-format==<version>` or `uv tool install clang-format==<version>`,
then:

```sh
vp run -F @wildflowerhealthio/watch-lifts-watchapp fmt:c         # format src/ and test/
vp run -F @wildflowerhealthio/watch-lifts-watchapp fmt:c:check   # fail if anything isn't formatted
```

## CI

`.github/workflows/ci-pebble.yml` runs on pull requests that touch this app,
`apps/fhir-sync-pebble`, either's slice or `global/pebble`, as two jobs covering both apps: **Lint + Test** runs
`fmt:c:check` and the host-side tests, and **Build** runs `pebble build` and
uploads each `.pbw` as a workflow artifact named after its app, ready to
sideload. The pebble-tool and SDK versions it builds with are pinned in
`.github/actions/setup-pebble-sdk`.

## Releases

This app and `apps/fhir-sync-pebble/fhir-sync-pebble-watchapp` ship with the Tauri app's releases, not on
their own. **Tauri Release — Prepare** (`.github/workflows/tauri-release-prepare.yml`)
writes the release version into both apps' `package.json` `version`, so don't
bump it by hand. `pebble build` accepts only `MAJOR.MINOR.PATCH` with major and
minor in 0–255, so a prerelease is dropped: release `1.2.3-beta.1` builds as
`1.2.3`, and Prepare fails on a major or minor over 255. The watch itself sees
only `MAJOR.MINOR` (`PebbleProcessInfo.process_version`); the `.pbw` and the
app store keep the patch. Once the release PR merges, **Tauri Release — Publish**
builds both apps from the tag and attaches `watch-lifts-<version>.pbw` and
`fhir-sync-pebble-<version>.pbw`, named with the full release version, to the
draft GitHub Release. Its `platforms` input takes `pebble` to rebuild just
these. For a non-prerelease it then uploads both to their Pebble app store
listings as unpublished releases, which you publish from the store dashboard;
the first release of each app is uploaded by hand. The secret it needs and why:
[App Store Release Explanation](../../../docs/Pebble/App%20Store%20Release%20Explanation.md).

## Target platforms

`targetPlatforms` in `package.json` controls which watches you build for. This
app targets only **emery** (Pebble Time 2). The other modern platforms are
**gabbro** (Pebble Round 2) and **flint** (Pebble 2 Duo); the original Pebble
platforms are aplite, basalt, chalk and diorite. Add any of them to
`targetPlatforms` to build for it.

## Project layout

```text
src/c/           C source for the watchapp
src/pkjs/        The PebbleKit JS bundle, built from pkjs/ (gitignored)
pkjs/            The PebbleKit JS, in TypeScript (watch-lifts-pkjs)
test/            Host-side tests of the C (watch-lifts-test)
resources/       Images, fonts, and other bundled resources
package.json     Project metadata (UUID, platforms, resources, message keys)
wscript          Build rules: bundles pkjs/, then the SDK's defaults
```

By default this project is configured as a watchapp. To make it a watchface,
set `pebble.watchapp.watchface` to `true` in `package.json`.

## Documentation

Full SDK docs, tutorials, and API reference: <https://developer.repebble.com>
