# AGENTS.md — apps/watch-lifts

**WatchLifts**: a Pebble watchapp for a barbell program. The watchapp itself,
C for the watch and PebbleKit JS for the phone, is
[`watch-lifts-watchapp`](./watch-lifts-watchapp/README.md); its settings page
is [`watch-lifts-web`](./watch-lifts-web/AGENTS.md). The package beside them,
`watch-lifts-core-js`, holds the session the watch is sent and the two ways
the page makes one: from each chosen lifter's Strength record, once signed in,
or from the lifters' names and weights typed into its table. The lifters enter
their sets on the watch, in the order they choose, starting and ending each one,
each can warm up before their first set at an exercise, started and ended the
same way, the watch counts each one's rest and vibrates when it has been long
enough, and
the finished workouts go
to the phone, which keeps them until the page has written them to the lifters'
records. [Watch Session Explanation](./docs/Watch%20Session%20Explanation.md)
is the model the parts share.

## Packages

- `watch-lifts-watchapp` — the Pebble app: its `package.json` is the Pebble
  manifest, with the PebbleKit JS build in `pkjs/` (`watch-lifts-pkjs`) and
  the host-side C tests in `test/` (`watch-lifts-test`).
- `watch-lifts-web` — the settings page, published at
  <https://watch-lifts.wildflowerhealth.io/>.
- `watch-lifts-core-js` — the pure layer.
  Namespace modules, all re-exported from the package index. For the settings
  page: `LiftSettings` (the names and weights as Effect Schemas, whole pounds
  from 0 to 999, a name and a row per lifter and a weight per exercise;
  `toJson`, `fromJson`, `toSavedJson` and `DEFAULT`) and `WorkoutDue` (what
  one lifter's Strength record says about the workout due, over
  `strength-core`'s `PlannedWorkout.make`; which lifters make a session
  together; and that session, `toSession`, on `strength-core`'s common bar
  for its unit, each lifter under a name the watch shows unlike the other's),
  and `WorkoutSubmission` (a waiting finished workout as
  `PlannedWorkout.submit` takes one, its ids the same on every write;
  `changeSet`, one set's reps and form as the lifter checks them, its time
  left as it is; and `submit`, what writing it puts on the record, or why it
  can't be written).
  For the PebbleKit JS, also exported alone as `watch-lifts-core-js/pkjs`:
  `Session` (the session the watch shows, its caps, `make`, `makeOfRecords`,
  `decode`, the watch's `Session` message and the sessions sent),
  `FinishedWorkout` (a finished workout from the watch decoded, what the phone
  keeps of the sessions sent and the workouts waiting and written, and the
  answer the watch waits for) and `PhoneSettings` (the exercises and the bar
  of the table, what the page's `webviewclosed` response leaves the phone
  keeping, `afterResponse`, the one value kept in `localStorage`, the page's
  URL pre-filled with it, and the session the settings make). No DOM, no
  React, no platform imports.

Where the page may hand the settings back to (`ReturnTarget`) and the
`webviewclosed` response's decoding (`decodeWebviewResponse`, which
`PhoneSettings.decodeResponse` builds on) are
[`pebble-configuration`](../../global/pebble/pebble-configuration/README.md)'s,
generic over the settings.

## Rules

- **There is one session.** `Session.Type` is what the watch is sent,
  whichever way the page made it. A session made from the lifters' records is
  the same session knowing more (`Session.OfRecords`): each lifter's Patient
  id (`LifterOfRecord`) and each planned exercise's `ExerciseRequest` id
  (`PlannedExerciseOfRecord`), which writing the finished workouts back needs. `Session.make` and `Session.makeOfRecords` share every check and
  the one list of exercises. Those ids stay on the phone:
  `Session.toWatchMessage` writes none of them.
- **The phone forgets a finished workout only on the page's word.** The page
  opens with `waiting` in the URL's fragment and names the workouts written,
  or removed by the user, in `written` of its response, with a session or
  alone (`PhoneSettings.toSessionResponse`, `toWrittenResponse`). A page
  closed without a hand-back changes nothing on the phone.
- **A session is handed back in one of two responses, and the phone keeps it
  whole.** From the table: the settings and a session id
  (`LiftSettings.toSavedJson`), and PebbleKit JS makes the session
  (`PhoneSettings.toSession`). From a signed-in page: the session itself
  (`PhoneSettings.toSessionResponse`), since PebbleKit JS cannot read a
  record. `PhoneSettings.afterResponse` takes either and returns what to
  keep: the settings, for the table's next opening, and the session, sent to
  the watch then and at every start.
- **`LiftSettings`' JSON is external contract, both ways.** The PebbleKit JS
  opens the page with `toJson`'s in the `weights` query parameter
  (`PhoneSettings.configurationUrl`), and the page hands `toSavedJson`'s back,
  which `PhoneSettings.decodeResponse` parses. `LiftSettings.Schema` and
  `SavedSchema` are pinned to `PhoneSettings.Settings` and `Saved`, so a field
  changed on one and not the other fails to compile, and
  `phone-settings.test.ts` round-trips generated settings through both.
- **The page mints the session's id, a new one at every save or send.** The
  watch knows a session only by its id: the same id arriving again changes
  nothing on the watch, so the PebbleKit JS keeps the session and sends the
  same one at every start, until a finished workout of it has come back. A
  finished workout's id is the session's id and the lifter's index, so a
  session is written once however often it is sent: a changed session needs a
  new id.
- **The wire layout and the caps are shared with the watch's C.**
  `Session.toWatchMessage` writes the 206 bytes `session_wire_decode`
  (`watch-lifts-watchapp/src/c/session-wire.c`) reads, and `Session`'s caps
  are `session.h`'s; the app's `test/session-wire.test.ts` round-trips one
  through the other and compares the caps.
- **The watch stores the entries and only what they don't say:** the exercise
  chosen, who has the watch on and the start of the set or warm-up under way.
  A warm-up is an entry, before its lifter's first set at the exercise. Whose turn it
  is, the exercise under way and the end are read from them every time
  (`watch-lifts-watchapp/src/c/workouts.c`), so nothing stores a turn or
  advances one. Either lifter can start their set, in turn or not, so the start
  is stored with whose it is, and the order they go in is read from who entered
  first. The turn rule is written once, in `workouts.c`.
- **What the screen says and does is decided without `pebble.h`:** the log's lines
  and choices in `workout-log.c`, what a press does in `log-view.c`, where
  everything is and how it moves in `log-layout.c`. Those, `workouts.c`, `rest.c`
  and the words (`workouts-text.c`) are what the host tests drive. `state_do` does
  what a press asks for; `windows/log-window.c`, the one window, and `views/` only
  draw and pass presses on. The log is made again after every act: an `Entry`
  from before a change is refused.
- **Nobody is the wearer unasked** but a lifter alone: heart rate read during a
  set is written to the wearer's record. The question chooses nobody it has no
  remembered name for: the cursor is then on no choice. A lifter it offers is
  chosen, so it passes over a Select in the second after the cursor comes to
  them.
- **No run of fast presses finishes, drops, cancels or discards the workouts.** Select is
  passed over when finishing becomes the one thing left to choose and when
  anything is asked, until a second has passed without one (`LogView`'s
  `ignores_select`), and what is asked starts on the answer that keeps the
  workouts. Sitting out and taking an entry back are guarded the same way, since
  a Down held too long lands on them. Cancelling the workouts, from the line
  above the plan or from "Finish with sets left?", always asks "Cancel workout?"
  first, and drops them as finishing with no set entered does: nothing is kept
  or sent.
- **What arrives moves nothing.** A session that comes during a workout adds the
  last choice and a mark in the top line, and leaves the cursor, the offset and
  the heights as they were (`log-layout.test.ts`).
- **A set can be of more reps than asked for,** up to `SESSION_MAX_REPS`, 99, on
  the watch, on the phone (`FinishedWorkout.isOfSession`) and on the record;
  Strength counts it as met. More sets than asked for is refused at every step.
- **A set's time is never made up.** One started and ended within 5 seconds, or
  over 255 apart, is kept as not known. So is one a clock set back would put
  over another set, and so is the rest before any of these. Such a set goes on
  the record over the whole workout; no rest does.
- **The watch's weight a side is `strength-core`'s `BarLoading` in C**
  (`session_load_per_side` in `watch-lifts-watchapp/src/c/session.c`): half
  of what the load is over the bar, written to the quarter. The app's
  `test/bar-loading.test.ts` holds the two together over every load the wire
  carries, so change both.
- **The rest is read from the sets too** (`rest.c`), from the end of one to the
  start of the lifter's next, and the one vibration is
  scheduled from it afresh after every change to the workouts
  (`rest-vibration.c`, which `state.c` calls): a timer while the app runs and
  a wakeup for when it was left. Nothing stores a rest or starts one.
- **The watch never gives up the only copy of a workout without a press.**
  Workouts under way and finished workouts the phone has not confirmed are
  replaced only by a choice that asks first, on the answer that keeps them;
  finished workouts that are all on the phone go when the next session
  arrives (`state_session_arrived`).
- **A discard on the watch forgets the session too** (`state_discard_finished_workouts`),
  unless one is waiting: the phone may hold the discarded workouts, and a
  session started again would finish under the same workouts' ids.
- **What the phone keeps is read part by part** (`PhoneSettings.decodeStored`):
  one session or workout this build can't read never costs the others, and the
  stored text is put aside under `settings-undecodable` before it is
  rewritten.
- **The phone answers a finished workout only once it is stored.**
  `pkjs/src/index.ts` writes `FinishedWorkout.receive`'s `kept` to
  `localStorage` before it sends `FinishedWorkoutReceived`; a workout of a
  session it never sent is not answered. Nothing in the PebbleKit JS writes to
  a record.
- **The finished workout's wire layout is shared with the watch's C** as the
  session's is: `finished-workout-wire.h` and `FinishedWorkout`'s offsets, held
  together by the app's `test/finished-workout-wire.test.ts`.
- **A finished workout passes through four places that can be of different
  versions:** the watch's C, the PebbleKit JS, `localStorage` and the page. The
  phone reads every version of the message, and what is added to a finished
  workout's JSON goes beside the fields already there
  (`setTimesByExerciseIndex` and `warmUpTimesByExerciseIndex` beside
  `setRepsByExerciseIndex`), so a page or a phone from before it still reads
  the reps.
- **A heart rate never costs a set.** What can't be read of one is no heart
  rate (`heartRate` is `null`), and the reps beside it stand. It is kept as one
  text of hex, two digits a sample, since the page is handed it in its URL.
- **The heart rate goes on the record cut into sets, rests and warm-ups,** an
  Observation for each, by `strength-core`'s `WorkoutHeartRate`: the phone and
  the page pass the whole trace and the warm-ups' spans on and decide nothing
  about them.
- **The heart rate is sampled more often than it is kept.** The app asks for a
  reading every 3 seconds and keeps the latest in each 5 (`heart-rate-trace.c`),
  so one that comes late leaves no gap. Each sample says whose it is, and only
  the watch knows: a lifter's readings are picked out before they are sent.
- **Persist keys are never renumbered,** and every entry is persisted as it is
  made (`state.c`): the workouts change only through its `state_*` functions.
- **`localStorage` outlives a build.** `PhoneSettings.decodeStored` returns
  `null` for a record it can't decode and never throws; the PebbleKit JS then
  starts from the defaults and overwrites it. A field added to what is kept
  needs a decode for records without it: a record with a `sessionId` and no
  `session`, as the build before sessions were kept whole wrote, has its
  session made again from its settings.
- **The `pkjs` entry runs on ES5.** The phone's PebbleKit JS runtime is ES5,
  so nothing reachable from `src/pkjs.ts` may import Effect or any other
  module needing ES2015, or call an ES2015 method; its modules import nothing
  from the rest of the package, not even types, and decode with hand-written
  checks in place of Schemas. The watchapp's build type-checks them against
  ES5's library and fails on a violation. `WorkoutDue` and `WorkoutSubmission`
  need `strength-core`, and so Effect: they are the page's, and nothing
  `pkjs.ts` reaches imports them.

## References

- [Architecture / slice layering](../../slices/AGENTS.md)
- [watch-lifts-watchapp README](./watch-lifts-watchapp/README.md) — the watchapp, the settings hand-off and the wire
- [apps/fhir-sync-pebble](../fhir-sync-pebble/AGENTS.md) — the same pattern, with a SMART sign-in
- [Property Testing Reference](../../docs/Testing/Property%20Testing%20Reference.md)
