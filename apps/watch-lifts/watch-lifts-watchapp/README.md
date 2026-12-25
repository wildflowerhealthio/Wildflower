# watch-lifts-watchapp

WatchLifts, a Pebble watchapp for a barbell program: the phone sends it a
session, the one or two lifters sharing a bar and, at each exercise, the load
and the sets and reps each is asked for, and the lifters enter their sets on
the wrist, alternating set by set. It is C for the watch and PebbleKit JS for
the phone, which opens the settings page and sends the watch the session it
saves. The watch counts each lifter's rest and vibrates when it has been long
enough, and sends each finished workout to the phone, which keeps it until the
settings page has written it to the lifter's record.
[Watch Session Explanation](../docs/Watch%20Session%20Explanation.md) is the
model the watch, the phone and the page share.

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

Every screen has the title bar above and, but for the finish screen, the
heart-rate and clock bar below. **Back leaves the app, and nothing is lost by
leaving**; from the menu, the finish screen and the new-session question it
first returns to the screen under them. No screen takes a long press
of Up or Down. The screens are for emery's 200 x 228.

| Word               | What it is                                                                                                   | What it is not                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| session            | The planned workouts of the one or two lifters sharing a bar, as the phone sends them: one list of exercises | A workout: nothing in it is performed                                          |
| workout            | One lifter's sets as entered                                                                                 | Shared: two lifters, two workouts                                              |
| enter, entered set | Putting a set on the watch, and the set once there. Strength's word ("the reps entered")                     | "Record", which here is a person's FHIR record. "Log", which in C is `APP_LOG` |
| turn               | The set to enter next: exercise, lifter, set number                                                          | Stored                                                                         |
| take back          | Remove an entry, as if it had not been entered                                                               | Changing the reps of a set, which keeps its time                               |
| sit out            | A lifter takes no more turns at the exercise under way                                                       | Skipping the exercise for both                                                 |
| rest               | How long since the lifter whose turn it is entered their own last set, against how long is enough            | A countdown, or a state the watch is in                                        |

### Before the workouts start (`windows/session-window.c`)

- **No session yet**, while the watch holds none: "Open WatchLifts' settings
  on the phone and send today's session." No button but Back does anything.
- **Session received**: the lifters as the title ("Ruth and Chloe"), their
  names heading two columns, and each exercise with its sets x reps and each
  lifter's load under their name. Where the lifters are asked for different
  sets x reps, each follows its load ("85 1x5"); a lifter whose planned workout
  lacks the exercise has a dash. The unit and bar ("lb, 45 bar") and "Select:
  start" stay under the list. A lifter alone has no column heads.
  - **Select** starts the workouts; that moment is each workout's start.
  - **Up, Down** scroll an exercise at a time when the list is longer than
    fits; the foot then has a line saying which are shown ("1-2 of 5").

### An exercise (`windows/exercise-window.c`)

The exercise under way is the title. Each lifter has a half of the screen and
keeps it for the whole workout, the first lifter on top. The half of the
lifter whose turn it is is filled blue, with the set ("set 3/5"), the load and
reps ("60 lb x 5") as the largest type on the screen, and the plates that go on
each side of the bar ("45+5 a side"). At the right of that line is the lifter's rest,
counting up each second from their own last set ("rest 2:10"); once it has
been long enough it reads "rested 3:00" in a white box and keeps counting. The
other half is what that lifter does next: the
same lines in smaller type with "load next", or "last set 1 short" when their
last set at the exercise fell short of its reps. A lifter with no set left at
the exercise has "done" or "not in your workout" with what they load at their
next exercise ("next: 55 lb Bench Press"), or "sitting out" with the sets
entered before ("2 of 5 sets entered"). A lifter alone has the whole screen: the
load, the reps and the plates on a line each, and the rest under them.

The plates are heaviest first, with how many of a weight there are when more
than one: "2x45+25+5 a side".

- The bare bar reads "empty bar", and a load lighter than the bar "less than
  the bar".
- What the plates can't make follows them, as what each side still lacks:
  "25 a side, 1.25 short", or "empty bar, 1.25 short" for a load over the bar
  by less than the lightest pair.
- Beside a rest or a note the plates give way, not the rest. A wording too
  wide for the line drops "a side" ("2x45+25+5"; "bar, 1.25 short"; "below the
  bar"), then is set in lighter and then in smaller type. When not even that fits,
  the line has the whole weight a side instead, "123.75/side": the plates are
  never cut short.

- **Select** enters the set at the reps shown. The turn passes. For a second
  after Start it enters nothing, so a double press of "Select: start" is not a
  set.
- **Down** takes one off the reps to enter, down to 0, a set attempted with no
  rep made; **Up** puts one back, up to the reps asked for. The bottom line
  then reads "4 of 5 reps", in place of the plates in a half, so the load stays the largest
  type. The number is forgotten if the app is left before Select.
- **Select, held** opens the menu.

When the last set is entered the finish screen opens. Behind it this screen
reads "No set left.": Select opens the finish screen again, and Select held
the menu.

### The menu (`windows/menu-window.c`)

Only the rows that can be done:

- **Take back**, naming the latest entry, a set or a sit-out ("Ruth set 3, 4
  reps", "Chloe sat out"), and the exercise when it is not the one under way
  ("at Squat"). It removes the entry: the turn returns to where it was, at the
  reps asked for. Taking back again removes the entry before, into earlier
  exercises too. It is the only correction on the wrist.
- **Ruth sits out**, one row for each lifter with sets left at the exercise
  under way. The lifter keeps the sets already entered and takes no more turns
  there; taking the sit-out back, while it is the latest entry, brings them
  back.
- **Finish workout** opens the finish screen.

**Up, Down** move, **Select** does the row and closes the menu, **Back** closes
it.

### Finish (`windows/finish-window.c`)

"Finish workout?": under each exercise, each lifter's reps set by set, a dash
for a set asked for and not entered ("5 5 4 - -"), "sat out" for a lifter who
sat out with none entered and "not in workout" where their planned workout
lacks the exercise. It has no heart-rate and clock bar, so three exercises of
two lifters fit without scrolling; reps too wide for their line, as eight sets of two
digits are, are set in smaller type so every set shows. It opens when no set is left, and from the
menu at any time.

- **Select** finishes. Nothing is entered or taken back after it. For a second
  after the screen appears Select does nothing: the Select that entered the
  last set opens this screen, and a double press of it must not finish.
- **Up, Down** scroll an exercise at a time when there are more than fit; the
  foot then says which are shown ("1-3 of 5").
- **Back** returns to the exercise, where the menu can still take back.

### Workout finished (`windows/finished-window.c`)

When the workouts started and ended ("17:02 to 17:51"), and for each lifter
where their finished workout is: "waiting" until the phone has confirmed it
keeps it, then "on the phone"; a lifter who entered no set has "no sets" and
no workout.

- While a workout waits: "Waiting for the phone. Kept here until it has them.
  Hold Select to discard." The watch is the only place it is known to be.
  **Select, held** asks "Discard these workouts? The phone has not confirmed
  them.", and only **Select, held** again discards them, for a phone that is
  never coming back; Select keeps them. The screen then reads "No session
  yet", unless a session was refused while the workouts were under way, which
  is taken. As on the question below, Select does nothing, pressed or held,
  for a second after the screen appears and after it asks.
- Once every workout is on the phone: "Open WatchLifts' settings on the phone
  to save them to your records." Nothing but Back does anything, and the next
  session the phone sends replaces them.

### A new session while workouts are under way (`windows/new-session-window.c`)

"New session from the phone. Keep entering this one?" **Select**, or Back,
keeps the session held and its workouts, and that session does not ask again.
**Select, held** asks once more, "Discard these workouts?", and only **Select,
held** again discards them and takes the new session; Select or Back there
keeps them. The question appears when the phone's message arrives, not when
the lifter asks, so for a second after either question appears Select does
nothing, pressed or held: a hold meant for the menu of the screen under it
discards nothing. If the workouts have timed out by the second hold, they are
finished and kept instead.

### The rules

The watch stores what was entered (for each lifter, at each exercise, the reps
of each set, and when it or a sit-out was entered) and the exercise the lifters
chose, which nothing entered says before the first set there (`workouts.h`).
Whose turn it is, which exercise and which set are read from those every time
and never stored, so a restart can't land in a state the sets disagree with.

**The plates** (`bar-loading.c`). The watch works them out from the session's
unit and bar and the lifter's load; the phone sends none. The rule is
`strength-core`'s `BarLoading` written again in C, since the watch can't run
it: greedy, heaviest first, from ten pairs each of 45, 35, 25, 10, 5 and 2.5 lb,
or of 25, 20, 15, 10, 5, 2.5 and 1.25 kg (`AvailablePlates.COMMON`).
`test/bar-loading.test.ts` holds the two together, so a plate or a rule changed
in one and not the other fails it. Which plates a gym has is not a setting.

**The turn** (`workouts_turn`). The exercise under way is the one chosen, while
some lifter has a set left there, and otherwise the first, in the session's
order, at which some lifter has. At it, the turn is the lifter with sets left
who has entered the fewest, the first lifter on a tie. No screen chooses an
exercise (`state_choose_exercise`), so they come in the session's order.
Everything else follows:

- Two lifters alternate from set 1, the first lifter first.
- A lifter alone takes every turn.
- A lifter with more sets than the other finishes them alone. Deadlift at 1x5
  for one and 3x5 for the other goes Ruth, Chloe, Chloe, Chloe.
- At an exercise one lifter's planned workout lacks, the other lifts alone.
- When nobody has a set left at the exercise, the next one is under way.
- An exercise left part-done for a chosen one keeps its sets, and is under way
  again when the chosen one is done and no earlier one has sets left.

A pair's workout of 30 sets is 32 presses: start, a Select for each set, and
Select on the finish screen.

**The rest** (`rest.c`). A lifter's rest runs from their own last set, at
whichever exercise; the other lifter's set is part of it. Rested enough is 3
minutes after a set that reached its reps and 5 minutes after one that fell
short, compiled in: the watch can't tell StrongLifts' easy set, 90 seconds,
from a hard one, so it has no shorter signal than the count. Resting is a line
on the exercise screen, not a state: every button does what it does without
it. The line changes once a second, and only while the exercise screen is the
top window.

**The vibration** (`rest-vibration.c`). The watch vibrates once, two short
pulses, at the moment the lifter whose turn it is has rested enough. A turn
that arrives with the rest already over gets none: someone has just pressed
Select. Nothing vibrates before a lifter's first set, and there is no setting
to turn it off.

- While the app is open the vibration comes from a timer, whichever screen is
  on top.
- When the app was left, a vibration at least 30 seconds ahead (Pebble's floor
  for a wakeup) is also a wakeup: it starts the app again on the exercise and
  vibrates. Nearer than that, it comes only if the app is open.
- Every change to the workouts cancels both and schedules the vibration now
  due, if any: start, a set entered, a sit-out, an entry taken back. Finishing,
  a time-out or discarding the workouts leaves none.
- Pebble refuses a wakeup within a minute of another app's. The refusal is
  logged and nothing else is tried: the vibration then comes only if the app
  is open.
- A vibration further ahead than the longest rest means the watch's clock was
  set back since the set; none is scheduled.

**The order of entries.** Each entry is stamped with the seconds since the
start, and always later than every entry standing: one made in the same second
as the latest (a double press), or after the watch's clock was set back, is a
second after that one. The entries then have one order across exercises, the
one they were made in (`workouts_next_entry`), and the latest is the one "Take
back" names.

**Changing what was entered.** Until the workouts finish, the reps of any set
can be changed (`workouts_change_reps`), its time staying, and any entry taken
back (`workouts_take_back_entry`): the lifter's sets after it at the exercise
move up one, keeping their times. An entry is known by its time as well as its
place, so one already taken back is refused. Taking back the latest entry makes
its exercise the one under way. Taking back an earlier one leaves the exercise
under way as it is, though an exercise before it then has a set left. In both
the exercise is chosen when the turn rule would give another. The menu takes
back the latest entry; no screen does the rest.

**The timeline** (`timeline.c`). The workouts as one line of stops: the entries
as made, the turn now, the turns to come in the order the turn rule gives them
if every set is entered, and the finish, with a heading wherever the exercise
changes. Before the workouts start it begins with the start. It is made from
the session and the workouts every time and never stored, and no screen shows
it.

**Finishing.** Each workout runs from the Start press to the last set entered,
whenever Finish is pressed. Finish with no set entered by anyone keeps
nothing and goes back to "Session received". More than twelve hours after
Start, workouts still under way finish themselves the same way, at the app's
start or at the next press, ending at the last set entered: a set is never
entered the next day against yesterday's start.

**A session arriving.** The phone sends its session whenever the watchapp
starts, until it holds a finished workout of it, so most arrivals are the
session already held, and change nothing. **Workouts the watch holds the only
copy of are never replaced without a press**: another session replaces the
one held freely only while nobody has pressed start, or once every finished
workout is on the phone.

- While workouts are under way the watch asks, as above, and the session
  waits (`s_waiting_session`). A session the lifter refused is remembered by
  its id, so the phone sending it again at every start asks nothing; a session
  with another id asks.
- While finished workouts wait for the phone, another session changes nothing
  and is not kept waiting: the phone sends it again at the next start. No
  press takes it but discarding the workouts on the finished screen. A discard
  takes the session that was refused while they were under way, when there is
  one. Otherwise the watch holds no session afterwards: the phone may have the
  workouts with only its answer lost, and the same session started again would
  be finished under the same workouts' ids, so the phone decides, and sends
  the session again only while it holds no finished workout of it.
- Finish with no set entered leaves no workouts to keep, and takes a waiting
  session.

The waiting session is not persisted: the phone sends it again at the next
start. When the phone sends the session held again, none is waiting any more.

**Until the phone confirms** (`finished-workout-sender.c`). The watch sends
each lifter's unconfirmed finished workout, one message at a time, the first
lifter's first, and keeps the session and the workouts. It marks a workout "on
the phone" only on the phone's answer, and persists that. It sends:

- on Finish, and when workouts time out;
- at every start of the app;
- whenever a session arrives from the phone, which proves its side is
  listening, so a phone that comes back while the app stays open gets them;
- whenever the phone comes back in reach (`connection_service`).

The phone's side starts a moment after the app and hears nothing sent before
it listens, though the message is acknowledged, so after each of those the
watch sends the unconfirmed ones again every 5 seconds, up to 5 times. The
watch goes on holding the session once its workouts are on the phone, until
another replaces it, so the same session sent again is never mistaken for a
new one.

The words are `src/c/session-text.c`'s and `src/c/workouts-text.c`'s. A title
wider than the bar drops from Gothic 28 bold to Gothic 24 bold, then ends in
an ellipsis; the load line of a turn drops from Bitham 30 black to Gothic 28
bold, then Gothic 24 bold.

## Settings

The session is made on the phone, on the page at
`https://watch-lifts.wildflowerhealth.io/`, built from
[`apps/watch-lifts/watch-lifts-web`](../watch-lifts-web/AGENTS.md), in one of
two ways. Signed in to the FHIR server the lifters' Strength records are on,
the user chooses who is lifting, one person or two, and the page makes the
session of the workout each is due. Not signed in, the user types the two
lifters' names and a table of each one's weight at every exercise, in whole
pounds from 0 to 999. It follows developer.repebble.com's "App Configuration
(Static)", as `apps/fhir-sync-pebble/fhir-sync-pebble-watchapp` does:

- `showConfiguration`: the PebbleKit JS (`pkjs/src/index.ts`) opens the page
  with the names and weights it keeps in its `weights` query parameter
  (`PhoneSettings.configurationUrl`): the ones last saved, or the defaults
  before any are. The finished workouts waiting on the phone go with them, in
  the fragment (`#waiting=`), which a browser never sends to the page's host.
  The phone app adds `return_to`.
- The page hands its response back to `return_to` as JSON, URI-encoded
  (`pebble-configuration`'s `ReturnTarget.handoffUrl`), with an id it minted
  for the session:
  - from the table, the names and weights with `"sessionId"`, 16 hex digits,
    beside them (`LiftSettings.toSavedJson`);
  - signed in, `{"session": …}`, the session whole
    (`PhoneSettings.toSessionResponse`): its id, unit and bar, each lifter's
    name and Patient id, and each exercise with what each lifter is asked for
    and the id of the `ExerciseRequest` it was read from; and beside it
    `"written"`, the ids of the waiting workouts the phone can forget, which
    the page also hands back alone (`PhoneSettings.toWrittenResponse`).
- `webviewclosed`: the PebbleKit JS works out what to keep
  (`PhoneSettings.afterResponse`), keeps it in `localStorage` and sends the
  watch the session. For the table that is the session the settings make
  (`PhoneSettings.toSession`): both lifters at Squat, Bench Press, Bent Over
  Row and Overhead Press for 5x5 and Deadlift for 1x5, at their weights in
  pounds on a 45 lb bar. For a signed-in page it is the session handed back,
  in the lifters' own unit on the common bar for it, 45 lb or 20 kg; the
  names and weights kept for the table stay as they were. An empty response
  means the page closed without saving, and changes nothing.
- `ready`: when the watchapp starts, the PebbleKit JS sends the session last
  kept again, under the same id, so one made while the watchapp wasn't
  running still arrives. Before the page has saved or sent one it sends
  nothing, and it stops once it holds a finished workout of that session.
- `appmessage`: a finished workout from the watch is kept and answered, as
  "What the phone keeps" below describes.

The JSON in the query parameter is
`{"lifterNames":["Lifter 1","Lifter 2"],"weights":[[60,50,50,50,85],[65,55,55,45,85]]}`:
a name and a row per lifter, one weight per exercise in the order above. The
page writes it with `watch-lifts-core-js`'s `LiftSettings.toJson` (see
[apps/watch-lifts](../AGENTS.md)).

## What the phone keeps

PebbleKit JS keeps one value in `localStorage`, under `settings`
(`PhoneSettings.Kept`): the names and weights the page opens pre-filled with,
and beside them (`FinishedWorkout.PhoneKept`):

- `sent`: the sessions it has sent the watch, whole, by id, oldest first; the
  last is the one the page last saved or sent. A session made from records
  holds the lifters' Patient ids and the `ExerciseRequest` ids, which the page
  needs to write the finished workouts back; they stay on the phone, and the
  watch's message carries none of them. The page saving a second session while
  the first is still on the watch loses nothing: the first's workouts find
  their session when they arrive. A session sent again under an id already
  there stays as it was first sent, since the watch keeps the first it
  received under an id.
- `waiting`: each finished workout the page has not written, with its own copy
  of its session.
- `written`: the ids of the workouts the page has written, of the sessions
  still in `sent`.

What trims it: a session leaves `sent` when a workout of a later one arrives
(the watch holds one session at a time and has moved on), and beyond the
latest 8 (`Session.MAX_SENT`), which bounds it for a phone no workout ever
comes back to. An older session with no workout yet is kept within those 8: it
may still be under way on the watch after the page has saved another.
`waiting` shrinks only when the page says a workout is written, or that the user
removed it there, and `written` with `sent`. A write `localStorage` refuses, as a full one does, throws: the
watch is not answered and keeps the workout.

What it does with a `FinishedWorkout` message (`FinishedWorkout.receive`):

- Its session is one the phone sent, or it is already waiting: the workout is
  kept, in place of any earlier copy, and the phone answers once it is in
  `localStorage`.
- The page has already written it (the answer was lost, and the watch sent it
  again): the phone answers and keeps nothing.
- The phone has no such session (its storage was cleared): it does not answer.
  The watch keeps the workout and says "waiting"; discarding it on the
  finished screen is the way out.
- It is not a workout of the session the phone has under its id
  (`FinishedWorkout.isOfSession`): a lifter the session lacks, more sets at an
  exercise than the lifter was asked for, a set of more reps than asked for,
  or a set where the lifter or the session has no such exercise. The watch
  enters none of these, so the two ends hold different sessions under one id;
  it is not answered or kept, as above.

At the watchapp's start the phone sends the last session sent
(`FinishedWorkout.sessionToSend`), from the table or from the records alike,
unless it holds a finished workout of it: the watch has then finished it.
Nothing here writes to a record: the page does.

Records an earlier build stored still decode (`PhoneSettings.decodeStored`):

- The settings with the one session last sent, whole, under `session`: that
  session is the one sent, with its ids, and no workout is waiting.
- The settings with a `sessionId` and no session: the session is made again
  from the names and weights.
- Weights alone: the default names and no session. The page opens with those
  weights, and the watch is sent nothing until the page saves.

The stored value holds the phone's only copy of the finished workouts, so it
is read part by part: settings that don't decode are the defaults, and each
session, waiting workout or written id that doesn't is left out, the rest
kept. Before a record with any part left out is rewritten, the text as it was
stored is put aside under `settings-undecodable` and logged, in
`showConfiguration`, `ready` and `appmessage` alike, so the page still opens.

## What the watch persists

`state.c` keeps what the watch holds in persist storage and reads it back at
start (`state_load`), so leaving the app, or the watch restarting, shows the
same turn:

| Key | Holds                                                                                                                                                                                        | Written                                                                                  |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1   | Nothing this build reads: an earlier build's table of weights                                                                                                                                | Never                                                                                    |
| 2   | The session, as its 206 wire bytes                                                                                                                                                           | When a session is taken                                                                  |
| 3   | The progress, 17 bytes: a version, the session's id, under way or finished, when the workouts started, for each lifter whether the phone has their finished workout, and the exercise chosen | At start, at finish, when the exercise chosen changes, and at each answer from the phone |
| 4   | The first lifter's workout, 168 bytes: for each exercise the sets entered, their reps and when, a sit-out                                                                                    | At start, and when an entry of that lifter's is made, changed or taken back              |
| 5   | The second lifter's workout, the same                                                                                                                                                        | At start, and when an entry of that lifter's is made, changed or taken back              |
| 6   | The id of the wakeup for the rest vibration, 4 bytes; absent when no wakeup is scheduled                                                                                                     | At every change to the workouts                                                          |
| 7   | The id of the session the lifter refused for these workouts, 8 bytes; absent when none is                                                                                                    | When the lifter answers "keep"                                                           |

Every entry is persisted as it is made: a set entered or its reps changed, a
sit-out or an entry taken back writes the one lifter's workout it changes. The
layouts of keys 3 to 5 are `src/c/workouts-persisted.h`'s, each within the 256
bytes one persist value holds. The progress an earlier build persisted is read
as nothing where it ends, so an update mid-workout keeps every set entered: 16
bytes under version 2, no exercise chosen, and 14 under version 1, no workout
on the phone either. Key 6 is `rest-vibration.c`'s, numbered in `state.h`.
Workouts not started are not persisted: keys 3 to 5 and 7 are deleted when a
session is taken and when Finish finds no set entered. At start the workouts
are read only under the progress of the session held, and whole: a value that
is missing, is another session's or holds what the session does not ask for
leaves workouts not started, and when it is a lifter's workout under good
progress that is logged.

A persist write the watch refuses is logged and nothing more: what it held is
then in memory only, and the screens carry on. What a restart then finds
depends on the write. A lifter's workout holds all their sets, so their next
write that succeeds makes up for a refused one; until then a restart shows
that lifter's workout as it was last written, or, when it was never written
(the write at Start was the one refused), workouts not started for both
lifters. A refused write of the progress at Start leaves a restart finding
workouts not started however many sets are entered after it.

## Wire

Three AppMessage keys, each a byte array. `Session`, phone to watch: 206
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
count or number past its cap, sets of no reps, no lifter or exercise, a name
with no NUL, and an
exercise no lifter has sets at, leaving the session held as it was. The watch
opens its inbox at `SESSION_WIRE_INBOX_SIZE`, the message's 214 bytes, over
AppMessage's guaranteed 124 as FHIR Sync for Pebble's is.

`FinishedWorkout`, watch to phone: 72 bytes, laid out in
`src/c/finished-workout-wire.h`. A version byte, the session's id, the
lifter's index, when the workouts started and when the last set was entered
(seconds since the epoch, low byte first), then for each of the 6 exercises a
count of sets and each one's reps. The session's id and the lifter's index
are the finished workout's id: the phone kept the session, and finds the
exercise ids there. `FinishedWorkout.decodeWatchMessage` refuses another
length or version and a lifter, count or reps past its cap. The watch opens
its outbox at `FINISHED_WORKOUT_WIRE_OUTBOX_SIZE`, 80 bytes.

`FinishedWorkoutReceived`, phone to watch: 9 bytes, the session's id then the
lifter's index, sent once the workout is in the phone's `localStorage` or was
written before. `finished_workout_received_wire_decode` refuses another
length, another session's id and a lifter the session lacks.

`Session.make` builds a session from each lifter's planned exercises: one list
of exercises, the first lifter's in order, then any only the second has. It
refuses, by name and without rounding or converting, a bar and loads not all
in one unit, a load that is not a multiple of 0.5, and anything past a cap.
`Session.makeOfRecords` is the same for planned workouts read from the
lifters' records, and the settings page says each refusal in plain words.

## Traps

- **Never renumber a persist key** (`state.c`): an installed watch still holds
  the old value under it. Key 1 held an earlier build's table of weights and
  is never read or reused.
- **A new message key needs a clean build.** `pebble build` updates
  `build/appinfo.json` but not `build/include/message_keys.auto.h`, so a new
  `MESSAGE_KEY_*` is "undeclared" until `pebble clean`.
- **The emulator's phone side hands a byte array over under the key's number
  alone.** PebbleKit JS documents the payload's keys as the manifest's names
  or their numbers. In the SDK emulator the bytes are under `"10001"`, and
  `payload.FinishedWorkout` is there holding nothing that decodes.
  `pkjs/src/index.ts` reads the name first, and only when it gives no workout
  tries every other value: an accommodation for the emulator, marked as one
  there. The emulator keeps `localStorage` in a `dbm.dumb` file under
  `~/.local/share/pebble-sdk/<version>/emery/localstorage/`; `pebble kill`
  can leave its index behind the data, so the last value written is at the
  end of the `.dat`.
- **A message sent before PebbleKit JS listens is acknowledged and lost.** The
  watch learns that a finished workout arrived only from the phone's answer,
  and sends again until it has one.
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
  layers hide their shadows, which would cover the last line shown; the foot's
  "1-3 of 5" is the cue instead. Each is as tall as the exercises that fit
  whole, so scrolling stops on a whole exercise and the foot counts right.
- **A window under the top one appears as the top one is removed.** The menu
  changes the workouts before it removes itself, so the exercise window reads
  the turn after the change.
- **The watch's milliseconds are not in step with its seconds.** Two
  `time_ms` readings a moment apart can differ by a second either way, so the
  second for which a window that has just appeared ignores Select
  (`windows/appear-guard.c`) runs on an `AppTimer`, not on the clock.
- **The tick service holds one handler for an app.** `ticks.c` is the only
  subscriber: a tick a minute for the clock, and a tick a second only while
  the exercise screen is on top with a rest counting. A window that subscribed
  on its own would stop the clock.
- **A wakeup that comes due while the app is open starts nothing.** The app
  subscribes to no wakeup handler, so the timer is the one vibration then.
- **One window is at the bottom of the stack at a time** (`phase_window_show`):
  the session, the exercise or the finished window, each replacing the others,
  so Back from any of them leaves the app.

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
- `finished-workout-wire.test.ts` does the same for the finished workout, both
  ways: `FinishedWorkout.decodeWatchMessage` reads the bytes
  `finished_workout_wire_encode` writes for generated sessions and sets, and
  `finished_workout_received_wire_decode` the bytes
  `FinishedWorkout.toReceivedMessage` writes, with the layout read from the
  driver.
- `bar-loading.test.ts` compares `bar_loading_make` with `strength-core`'s
  `BarLoading`, through `bar-loading-driver.c`, at every load the wire carries
  in both units: on the common bar, on a bar of no weight, and on generated
  bars.
- `session-text.test.ts` drives the session's words (`session-text.c`) and the
  per-side arithmetic (`session.c`) through `session-text-driver.c`.
- `workouts.test.ts` drives `workouts.c` and `workouts-persisted.c` through
  `workouts-driver.c`, one scenario (a session, then presses) per command
  line: an example for each line of the turn rule, choosing an exercise,
  sitting out, changing reps, taking back, finishing and the time-out; and
  properties over generated sessions and presses, against the rule written
  again in TypeScript (`workouts-model.ts`, which the timeline's, the rest's
  and the finished workout's tests share). The turn is the rule's after any
  presses, the session order's while no exercise is chosen, and never a
  lifter's with no set left; what is held is the entries standing and nothing
  else; taking each entry back from the latest restores exactly the workouts
  and the turn before it, whatever the clock said; and the persisted workouts
  come back from their bytes as they were, each within one persist value, the
  progress of earlier versions among them.
- `timeline.test.ts` drives `timeline.c` through the same driver: over
  generated sessions and presses, the entries as made behind the stop that is
  now, the turns then taken when every set is entered ahead of it, and a
  heading for each run of stops at one exercise; and that the largest session,
  its exercises taken in turns, fits.
- `rest.test.ts` drives the rest (`rest.c`) through the same driver: an
  example for each sentence of the rule, and over generated sessions and
  presses, the rest and the moment of the vibration against the entries the
  watch took, and both back as they were once an entry is taken back.
- `workouts-text.test.ts` drives the words of the exercise screen, the plates'
  and the rest's among them, the menu and the finish screen (`workouts-text.c`) through the
  same driver.
- `discard-confirmation.test.ts` drives `windows/discard-confirmation.c`, which
  the new-session question and the finished screen share, through
  `discard-confirmation-driver.c` and a timer stand-in: a hold in the second
  after the offer appears is ignored, the first hold that counts only asks,
  and nothing discards but a second hold a second after that.
- `state.test.ts` runs `state.c` through `state-driver.c`: the session kept
  across a restart under persist key 2, the same session arriving again, key 1
  left alone; each entry persisted as it is made, under the one key it
  changes; the same turn after a restart; and what another session does:
  taken before the start, asked about while workouts are under way, not asked
  about again once refused, and never replacing finished or timed-out
  workouts the phone has not confirmed. It builds `rest-vibration.c` too: the
  timer and the wakeup scheduled after each change, the wakeup only from 30
  seconds ahead, none left after finish, a time-out or a discard, the wakeup
  kept across a restart, a start by the wakeup vibrating, and a wakeup Pebble
  refuses. And what the phone's answer changes: a finished workout marked
  received in the progress and across a restart, another session left while
  one waits and taken once all are on the phone, no session held after a
  discard, and the same workouts after an update from a build that persisted
  an earlier version of the progress, mid-workout or finished.
  `state.c` and `rest-vibration.c` include `pebble.h`, so the build puts
  `test/pebble-stand-in/` on the include path: its `pebble.h` declares the
  persist, wakeup, timer and vibration calls, and the driver keeps them in
  memory; `discard-confirmation.c` runs on the same timers.

The drivers take a session as its wire bytes; `session-arbitrary.ts` generates
them.

`vp test --project @wildflowerhealthio/watch-lifts-pkjs` runs the PebbleKit JS over stand-ins for
the PebbleKit JS globals (`pkjs/index.test.ts`), and checks every message key
the phone reads or writes against the manifest's `messageKeys`
([how](../../../global/pebble/pebble-pkjs/README.md#testing-the-message-keys)). Run the C ones with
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
