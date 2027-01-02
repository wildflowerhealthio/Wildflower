# AGENTS.md — apps/watch-lifts/watch-lifts-web

The settings page of the [WatchLifts](../watch-lifts-watchapp/README.md) Pebble
watchapp. It is a SMART-on-FHIR app served from its own origin on GitHub Pages
(<https://watch-lifts.wildflowerhealth.io/>). The Pebble phone app opens it; the
user signs in to the FHIR server the lifters' Strength records are on, the
lifters check the workouts finished on the watch and save each to their record,
and the user chooses
who is lifting, one person or two, and sends the watch the session their
workouts due make. The table of the two lifters' names and weights, typed by
hand, is one press away for a lifter who is not signing in. Both end in the
same `Session` on the watch.

`apps/fhir-sync-pebble/fhir-sync-pebble-web` is the template for the shape
(`SmartAppRoot`, a relative `base`, one `index.html` entry, a build into the
package's own `dist/`, what the page was opened with kept across the sign-in). What
differs is below.

## Layout

- `main.tsx` — restores a GitHub Pages 404 redirect, keeps the address the
  page was opened at before the sign-in navigates away
  (`opened-page-store.ts`, over `sessionStorage`), and mounts `AppRoot` with
  it (`PageServices`).
- `page-url.ts` — `readPageUrl`: the names and weights in the `weights` query
  parameter, the finished workouts in the fragment's `waiting`, and
  `return_to` as a `ReturnTarget`. The store reads the kept
  address through it, so the page's inputs are read in one place.
- `app-root.tsx` — `SmartAppRoot` as `watchLifts` around `App`, under a line
  that swaps it for the weights table (`WeightsPage`). The shell stays
  mounted, hidden, under the table: it reads the sign-in's return out of the
  URL once. Its `openDemo` opens the app on a FHIR server in the page holding
  the published synthetic patients (`synthetic-data-published-snapshot/open-demo`,
  loaded only then), as every SMART app's does. While a save is under way on the
  signed-in page (`App`'s `onSaveUnderWayChange`), the line is disabled, with why
  above it: the table's hand-backs leave the page, which could cut the save off.
- `app.tsx` — completes the handshake under `SmartHandshakeGate`, which
  provides the runtime every read runs on (`useRunSmart`). There is no router:
  nothing here reads a route context.
- `session-page.tsx` — the page past the sign-in: `signed-in-session.tsx`, or a
  refusal banner for a foreign `return_to`.
- `signed-in-session.tsx` — the finished workouts, then the lifter choice, and
  every hand-back to the phone. `use-waiting-workout-writes.ts` checks the
  workouts against the records as the page opens and saves each on its press,
  `write-waiting-workouts.ts` is one lifter's checks, which of them wait for
  an earlier one (`inTurn`) and one save, and `waiting-workout-article.tsx`
  shows each: its sets to check (`sets-to-check.tsx`) over its save, or what
  came of it, its sets read by `exercise-sets.ts` and its day by
  `day-text.ts`.
- `lifter-choice.tsx` — the server's patients (`fetchPatientPage`, a page at a
  time) as checkboxes, at most `Session.MAX_LIFTERS` chosen, starting from the
  choice last made on this device (`chosen-lifters-store.ts`, patient ids in
  `localStorage`). A remembered lifter the pages read so far do not list is
  read by id (`fetchPatient`) and has a row above the list. The list is folded
  under a line naming the lifters, and says how many people could not be read.
  `listedPatientOf` gives each the name and
  birth line the page lists them by, as `smart-app-react`'s patient picker
  does, and the names the watch may show them under.
- `session-to-send.tsx` — reads each chosen lifter's training record
  (`strength-record`'s `readTrainingRecord`), makes the workout due
  (`WorkoutDue.make`) and, for each group `WorkoutDue.liftersOfEachSession`
  returns, the session (`WorkoutDue.toSession`), as a `session-offer.tsx`:
  shown by `session-table.tsx` over its send, or refused in the words of
  `not-one-session-message.ts`. A lifter with no workout to send is
  `lifter-without-workout.tsx`'s.
- `page-action.tsx` — the full-width button of a save, a send, "Done" and "Try
  again", filled when it is the page's main one.
- `session-id.ts` — `mintSessionId`, for both ways of sending.
- `weights-page.tsx` — the table, one row per exercise and one column per
  lifter, headed by a text input for the lifter's name, under the finished
  workouts on the phone to remove (`finished-workouts-on-phone.tsx`); or, for
  a foreign `return_to`, a refusal banner and no save.
- `config.ts` — the SMART registration (`WATCH_LIFTS_SCOPE`, the client ids),
  the storage keys and the telemetry target.
- The decisions live in [`watch-lifts-core-js`](../AGENTS.md) (`Session`,
  `WorkoutDue`, `PhoneSettings`, `LiftSettings`), `slices/strength`
  (`strength-core`'s `PlannedWorkout.make`, `strength-record`'s
  `readTrainingRecord`; see [apps/strength](../../strength/AGENTS.md)) and
  [`pebble-configuration`](../../../global/pebble/pebble-configuration/README.md)
  (`ReturnTarget`). The app reads and renders.

Each component has its own CSS module, BEM-named: the block is the file's name,
read as `styles['block__element']`.

The npm package is `watch-lifts-web`, and its slug is `watch-lifts`
(`APP_SLUGS.watchLifts`); its landing copy is `APP_DESCRIPTIONS.watchLifts`.
The OAuth `client_id` is `41525769337d543d1206bfcca47f2e99`
(`36d72f27a60c98d9fbda9f8f7f1476dc` in a vite dev build).

## Standalone only

No EHR launches it, and it is in no App Catalog, so it has no home-screen tile.
The page is only ever opened from the Pebble phone app, so the root URL is the
SMART sign-in: `SmartAppRoot`'s standalone branch renders the app's `AppLanding`
beside the `ConnectMenu`. The OAuth callback lands back on the same
`index.html`, where the launched branch mounts `App`.

## What the page shows

The page is opened on a phone before each workout, to send it, and after, to
save it. So a send is one tap on the first screen, and at most one button is
filled, the page's main one:

- **A save** while a finished workout is still to be saved: the first one's,
  top down, or its "Try saving again".
- **"Try again"** while a finished workout could not be checked. While its
  checks run it reads "Checking again…", disabled, and no session is offered:
  what they find may change the workout due.
- **"Done"** otherwise, once a finished workout is saved or removed: the lifter
  is going home, and the next workout is days away. Its send is below,
  outlined.
- **The send** when neither is there, and it is the only one. With two lifters
  due different workouts neither send is filled: which goes on the watch is
  theirs to say. Nor is it while a remembered lifter is left out, since it is
  then one lifter's workout where two are expected.

When a check or a save broke without an outcome, no button is filled: whether
that workout is saved is not known.

The lifters are one line, "Lifting: (names) Change", over the list of people it
opens, with a lifter's birth date when someone else the page has read has the
same name. The list starts open when nobody is remembered, and opens when a
remembered lifter is left out: not on the server, or one whose Patient could
not be read. A change of the choice leaves it open.

Nothing is offered while a finished workout is still to be saved, and not
removed: in place of the session, a line says the next workout is shown once
it is saved. Nor until every chosen lifter's record is read. A failed read
shows the failure; a record with resources that did not decode shows a banner
naming the lifter, since the day due may be wrong. Then, per lifter with no
workout to send:

- **No program** (no active request): says so and links to Strength to start
  one.
- **A program that could not be read** (active requests, and the program
  they instantiate is not among those the read could use): says the weights
  are there and the program is not, and does not say to start one.
- **An exercise of the day with no active request, or several**: names each
  ("Bench Press has no current weight", "Squat has 2 current weights") and
  links to Strength to start the program again.

Then, when two lifters are due different workouts, another program or another
day of it, a line saying so. Then each session that could be sent, headed by the
day, and by its lifter when it is not everyone's:

- **A session**: a table, one row per exercise and one column per lifter
  under the name the watch shows, each cell the load and sets × reps; and a
  line naming the bar the loads are on. A lifter's record holds no bar, so
  the page uses `strength-core`'s `BarLoading.COMMON_BAR` for the unit, 45 lb
  or 20 kg, and says it assumed it.
- **A refusal** (`Session.make`'s `NotOneSession`), in a banner: loads not all
  in one unit, a load that is not a whole or half unit, more than six
  exercises together, sets, reps or a load past the watch's caps. Nothing is
  rounded or converted to make a session fit. The advice to choose only one
  lifter is for two lifters only.

Under each session that can be sent is its button:

- Every chosen lifter planned, on the same day of the same program, and no
  remembered lifter left out: one **Send to watch**. One list of exercises: the
  first lifter's in order, then any only the second has.
- Otherwise one **Send (name)'s workout only** per planned lifter. Two lifters
  due different workouts are never sent one lifter's day for both.

A remembered lifter this server does not have is said to be left out, above
the session, and is forgotten at the next change of the choice. No session
is shown while a remembered lifter is still being read.

## The finished workouts

Checked against the lifters' records as the page opens, writing nothing, and
saved each on its own press, before any session is offered, since the workout
due follows from them. Each lifter's are checked in the order performed; a
save is one FHIR `transaction`, so a workout is on the record whole or not at
all. Those not saved come first, and stay where they are when saved; the reps
of one saved are folded away:

- **To check**: one the record plans, with its exercises and sets as the watch
  sent them. A set is a round button; pressed, it opens under its exercise a
  minus and a plus for its reps, 0 to 99 as on the watch, and "Not clean"
  (`aria-pressed`). As in Strength's Today, a set short of its reps takes the
  danger tint, and one not clean a "!" badge on its corner in the warning tint,
  which "Not clean" carries too and, pressed, its tint; the set's label says
  "not clean". The number of sets and their times
  never change (`WorkoutSubmission.changeSet`). Under the sets, "Check the
  sets, then save." over "Save to (name)'s record". The changes live in the
  open page: a failed save keeps them, a closed page forgets them.
  When a save settles, focus goes to the workout's heading, over what came of
  it, or back to its button when the save failed.
- **Waiting for an earlier one**: a lifter's later workout, while their
  earlier one is not saved, or its save is under way: "Save (name)'s earlier
  workout above first.", with its reps, as changed if the lifter changed them
  while it was to check. Once the earlier one's save has an outcome, saved or
  refused or failed, the lifter's workouts are checked again, since a failed
  save may have reached the record; the later one waits while the earlier one
  is still to save. Each workout is checked on its own, and which wait is decided over
  the checks (`inTurn`), so a removed earlier one frees the later one without
  a read. One on the record stays saved whatever the workouts before it show.
- **Saved**: with the load each exercise moves to, as Strength decides it from
  the sets as saved, a set not clean counting as failed; the reps folded under
  "(name)'s reps", as saved.
- **Saved earlier**: the server has the workout's `Procedure`
  (`strength-record`'s `isProcedureStored`), whatever its status. An earlier
  visit wrote it and closed without a hand-back, or its answer was lost; one
  since removed in Strength is not put back. The reps folded away are "as the
  watch sent them": the page keeps no word of a change saved on an earlier
  visit.
- **Not saved, with why** (`WorkoutSubmission.Refusal`): the record plans
  another workout now, has a later one, did not all decode, or has no program
  on the server signed in to; or the session
  was typed into the table and names no record. The reps are shown to enter by
  hand, as the lifter changed them when the save was refused.
- **Not saved yet**: a save failed, said above its "Try saving again", which
  looks for it on the record first; or a check failed, and "Try again" checks
  it again. The check after a failed save finds one that reached the record
  all the same, and it is then saved. After a failed save the sets can't be changed, and the page says
  "The sets stay as they were sent: that save may have reached the record.":
  a workout found on the record is not written again, so a change made
  between the tries would be lost. The lifter's later workouts wait for it.

**Removed from the phone**: any not on the record, to check, waiting, not
saved yet or refused, has "Remove from this phone". It says "Will be removed
from this phone when you send a session or press Done." over its reps as
changed, to enter by hand, and "Keep on this phone" undoes it until then, the
changes still there. While removed it holds nothing back: the lifter's later
workouts, the next session, "Done" and the main button are as if it were not
there. "Remove from this phone" and "Keep on this phone" are disabled while
any save is under way, which might be its own or rely on its removal. One
whose save failed adds that the save may have reached the record; the phone
forgets it all the same, and a workout on the record is never written again.
After any save, saved or failed, the lifters' records are read again before
the next session is offered. There is no confirmation: the undo until the
hand-back is the safeguard.

"Send to watch" and "Done" both tell the phone which it can forget. "Done" is
disabled while any save is under way: leaving the page could cut the save off
before it reaches the server, and the sets as checked live only in the page.

## The Pebble configuration handoff

1. The watchapp's PebbleKit JS opens the page with the current names and
   weights as `?weights=<JSON>` and the finished workouts as
   `#waiting=<JSON>` (`PhoneSettings.configurationUrl`), and the phone app adds
   `return_to`. `main.tsx` keeps that address in `sessionStorage` and takes the
   fragment out of the address bar, because the sign-in leaves for the server's authorize
   page and the callback comes back without the query.
2. A send mints the session's id and navigates to the return target with
   `PhoneSettings.toSessionResponse(session, written)` appended
   (`ReturnTarget.handoffUrl`): the session whole, a `Session.OfRecords`, with
   each lifter's Patient id and each planned exercise's `ExerciseRequest` id.
   PebbleKit JS keeps it on the phone and sends the watch the session without
   them.
3. The table lists the finished workouts on the phone above it, with their
   reps as the watch sent them and the same "Remove from this phone", under a
   banner when some could not be read. Without a sign-in it can't tell
   whether a record has them, and says only that they are on the phone;
   nothing there is saved. "Done, without saving the weights", shown once one
   is removed, hands back `PhoneSettings.toWrittenResponse` of those removed
   alone. The table's Save carries no removal, and a removed workout's line
   says so.
4. The table's Save checks the names and the whole table against
   `LiftSettings.Schema`, mints the session's id and navigates to the return
   target with `LiftSettings.toSavedJson(...)` appended; PebbleKit JS makes
   the session of them.

Every send and every save is a new session to the watch.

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
  page: the session handed back carries no token. What the page keeps on the
  device is the last choice of lifters, as patient ids.
- **A session's ids stay on the phone.** The hand-back carries Patient and
  `ExerciseRequest` ids to PebbleKit JS, for writing the finished workouts
  back; the watch's message has room for none and is sent none.
- **The watch's name for a lifter is their first given name, unless two
  would look alike there.** The watch shows 11 bytes
  (`Session.LIFTER_NAME_BYTES`), so names are compared as cut to that
  (`Session.isSameLifterNameOnWatch`). Two lifters alike by given name are
  sent by initial and family name, then by whole name, then as the given name
  cut short with "1" and "2" after it (`WorkoutDue.toSession`).
- **The program is told by its title, not its url.** Strength stores each
  lifter's program as their own `PlanDefinition`, so two lifters on one
  program never share a url; "the same workout" is the same title and day
  label.
- **`patientNameOf` and `birthLineOf` are not exported by `smart-app-react`.**
  `lifter-choice.tsx` restates the two lines they hold; import them when they
  are.
- **The patient list is read strictly**, through `fhir-r4`'s `Patient` schema
  (`fetchPatientPage`), as Strength's picker reads it: an entry it cannot
  decode is left out of the list.
- **A cell of the table is text until Save.** The inputs are `type="text"`
  with `inputMode="numeric"`, so a half-typed value is never rewritten. Save
  reads only digits as a number; anything else, a decimal included, fails the
  Schema, and the banner names every failing cell.
- **A name in the table is trimmed at Save, and must not be blank.**
- **A bad `?weights=` falls back to the defaults** without a message: the
  PebbleKit JS only ever writes valid settings. Weights without names, as an
  installed earlier watchapp writes them, are such a value.

- **The workouts travel in the fragment, never the query.** They hold patient
  ids and reps, and a query is sent to the host that serves the page.

## Scopes

`src/config.ts` requests

```text
openid fhirUser system/Patient.rs system/PlanDefinition.rs system/ServiceRequest.crus system/Procedure.crus system/Observation.crus
```

Strength's scopes without its `launch`, since no EHR launches the page, and
without writing a `PlanDefinition`: the page reads each lifter's training record
and writes finished workouts to it as Strength does, and changes no program. That string is what the page's OAuth client (the authorization
server migrations `0052_seed_watch_lifts_client` and
`0053_watch_lifts_writes_workouts`) allows, exactly; a test in
`authorization-server-rust`'s `src/db/clients.rs` reads `src/config.ts` and pins
the client to it.

## Development

`vp run -F @wildflowerhealthio/watch-lifts-web dev` serves on the port
`dev-app-ports.json` pins for `watch-lifts-dev` (5197). Open the root and
connect; a dev build signs in as its own client, whose first sign-in asks the
Owner, with a warning. Append `?return_to=http://localhost:<port>/` to try the
handoff without a phone. For `pebble emu-app-config` against it, point
`CONFIGURATION_URL` in `apps/watch-lifts/watch-lifts-watchapp/pkjs/src/index.ts`
at the dev server.

`vp test` for this package needs the workspace-local binary
(`node_modules/.bin/vp`) — the global `vp`'s bundled vitest cannot resolve
jsdom.

## Testing

- `session-page.test.tsx` — the page over a stub FHIR server holding lifters'
  records built through `strength-core`'s `make`s
  (`lifters-server.test-helpers.ts`), read through the real
  `readTrainingRecord` on the real `smartRuntimeFor`
  (`session-page.test-helpers.ts`): choosing two lifters, the session shown,
  what a send hands back as PebbleKit JS decodes it
  (`PhoneSettings.afterResponse`), the remembered choice, and each case that
  cannot be sent.
- `waiting-workouts.test.tsx` — the finished workouts over the same server,
  which stores what is submitted: nothing written before a save, each lifter
  saved on their own press and the next day offered only then, a set changed
  and marked not clean and written under the watch's ids and times, a second
  visit writing nothing, found already written, refused, failed and retried
  with the changes kept, removed in each state with the changes kept through
  an undo, a removed earlier one freeing the later one, removing locked
  during a save, and what the phone keeps after each hand-back.
- `not-one-session-message.test.ts` — the words for each of `Session.make`'s
  refusals.
- `app.test.tsx` — `App` over a stubbed handshake: the connecting state, and
  the sign-in's return opening the page on the server it named.
- `app-root.test.tsx` — that `AppRoot` mounts the shared shell as WatchLifts,
  reporting to its own Sentry project, mounts the app on a sign-in's return,
  and keeps the weights table one press away.
- `main.test.tsx` — the Pages 404 redirect is completed before anything reads
  the URL, the address the page was opened at is kept for after the sign-in,
  and the table opens filled from it.
- `weights-page.test.tsx` — the table and its save, and the finished
  workouts above it removed at its "Done".

## References

- [apps/watch-lifts/watch-lifts-watchapp README](../watch-lifts-watchapp/README.md) — the watchapp and the
  settings hand-off
- [apps/watch-lifts AGENTS.md](../AGENTS.md) — the umbrella, and the core
- [apps/strength AGENTS.md](../../strength/AGENTS.md) — the lifting resources and the
  record's reads
- [apps/fhir-sync-pebble/fhir-sync-pebble-web AGENTS.md](../../fhir-sync-pebble/fhir-sync-pebble-web/AGENTS.md) —
  the template app
- [slices/smart-app-react/AGENTS.md](../../../slices/smart-app-react/AGENTS.md) — the shell this app
  boots through
- [apps/wildflower-site AGENTS.md](../../wildflower-site/AGENTS.md) — how the sites are
  published
