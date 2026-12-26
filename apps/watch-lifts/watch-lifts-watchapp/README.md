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

One window, the timeline (`windows/timeline-window.c`), is up from the
session's arrival until the workouts are finished: the workouts as one line of
stops. Up goes back through them and Down on, and each set of both lifters is a
stop, in the order they lift. Every window has the same line at the top,
the time and the heart rate. The screens are for emery's 200 x 228.

| Word               | What it is                                                                                                   | What it is not                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| session            | The planned workouts of the one or two lifters sharing a bar, as the phone sends them: one list of exercises | A workout: nothing in it is performed                                          |
| workout            | One lifter's sets as entered                                                                                 | Shared: two lifters, two workouts                                              |
| enter, entered set | Putting a set on the watch, and the set once there. Strength's word ("the reps entered")                     | "Record", which here is a person's FHIR record. "Log", which in C is `APP_LOG` |
| turn               | The set to enter next: exercise, lifter, set number                                                          | Stored                                                                         |
| stop               | One place on the timeline: the start, an exercise's heading, an entry, a turn or the finish                  | Stored                                                                         |
| now                | The stop the workouts are at: the start before they are started, then the turn, then the finish              | The stop on the card, which Up and Down change                                 |
| set under way      | The turn's set once its lifter has started it, until it is ended, sat out or cancelled                       | A state apart from the turn                                                    |
| take back          | Remove an entry, as if it had not been entered                                                               | Changing the reps of a set                                                     |
| sit out            | A lifter takes no more turns at the exercise under way                                                       | Skipping the exercise for both                                                 |
| rest               | How long since a lifter's own last set ended, against how long is enough                                     | A countdown, or a state the watch is in                                        |
| wearer             | The lifter who has the watch on                                                                              | The lifter whose turn it is                                                    |

### The timeline

The stop the lifters are at is on a card, with one row of the stop before it
above and the next ones below. Beside them is a bar in the colour of where the
stop is, yellow for past, green for now and blue for to come, with a notch
pointing at the card. Level with the Select button is an icon of what Select
does there: an arrow starts something, three dots change something, a square
finishes, a tick gives the answer to what is asked. Without an icon, Select does
nothing.

- **Up, Down** go a stop back and on. **Held**, they jump to the next
  exercise's heading, now, the start or the finish.
- **Back** returns to now. At now it leaves the app, and nothing is lost by
  leaving.
- Away from now, the rest of the lifter whose turn it is takes the clock's
  place in the top line. The heart rate is always there.

Whatever the watch asks, it asks on the card itself, which fills with the bar's
colour: Up and Down change the answer, Select gives it and Back asks no more.
No window opens, and a press while the stops slide counts, so two quick presses
on a set are always two.

Four times Select does nothing until a second has passed without it, since one
press too many would do what can't be undone or is easily missed: when the
finish becomes now, when "Finish?" is asked, when who has the watch on is asked
with a lifter already chosen, and when the answer becomes "sit out" or "take
back". A run of presses with no pause goes no further there, however long it is.

**The start.** Before the workouts start it is now, with the lifters, the unit
and the bar ("lb, 45 bar"). Select asks "Who has the watch on?" by name. The
last wearer is already chosen when one of the lifters is them; otherwise nobody
is, the card says "Up or Down to choose", and Select does nothing until then.
Select with a lifter chosen starts the workouts; that moment is each workout's
start. A lifter alone is not asked, and is the wearer. Select on an exercise or
any of its sets asks the same and starts with that exercise. Once under way the
start is the first stop, and Select there changes who has the watch on, for the
sets started from then on, asking the same with the wearer chosen.

**The next set.** The exercise and the rest running at the top, then the lifter
and which set of how many, the load and reps as the largest type, and the plates
that go on each side of the bar ("45+5 a side"). Under the card is the other
lifter's next set with their own rest running, or the exercise beside it when
that set is at another one. A rest that has been long enough is called "rested"
and counts on.

- **Select** starts the set. The card fills green, with a timer and the reps at
  those asked for.
- **Up, Down** count the reps one at a time: up past those asked for, to 99, and
  down to 0, a set attempted with no rep made. One Down below 0 is "sit out".
  **Down held** goes straight there, and **Up held** from there back to the
  reps the question started at. Any other press held counts as one.
- **Select** ends the set and enters the reps, and the next turn slides in. So
  two quick presses enter a set done as asked, after the fact.
- **Back** cancels the start. Leaving the app keeps it: the set is still under
  way when the lifter comes back, its time running on.

**A set entered.** The rest before it, the reps against those asked for, in red
when they fell short, and how long it took, or "not timed". Select asks the reps
the same way, from the ones entered, and one Down below 0 is "take back". A
lifter's sit-out is a stop too, and can only be taken back.

**A stop to come.** An exercise's heading has what each lifter has left there
("60 lb 5x5"; "60 lb, 3 left"). Select there or on any of its sets makes it the
exercise under way ("do this now"). Later sets of the exercise under way are
only to look at. The heading of an exercise already begun has the reps entered
there, set by set, with a dash for each set left ("5 5 4 - -").

**The finish.** Select asks "Finish?" over how many of the session's sets are
entered; Select again finishes, and nothing is entered or taken back after it.
Back keeps lifting. When no set is left the finish is now.

The plates are heaviest first, with how many of a weight there are when more
than one: "2x45+25+5 a side".

- The bare bar reads "empty bar", and a load lighter than the bar "less than
  the bar".
- What the plates can't make follows them, as what each side still lacks:
  "25 a side, 1.25 short", or "empty bar, 1.25 short" for a load over the bar
  by less than the lightest pair.
- A wording too wide for the line drops "a side" ("2x45+25+5"; "bar, 1.25
  short"; "below the bar"), then is set in smaller type. When not even that
  fits, the line has the whole weight a side instead, "123.75/side": the plates
  are never cut short.

### No session yet (`windows/no-session-window.c`)

While the watch holds no session: "Open WatchLifts' settings on the phone and
send today's session." No button but Back does anything.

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
nothing, pressed or held: a press meant for the screen under it discards
nothing. If the workouts have timed out by the second hold, they are
finished and kept instead.

### The rules

The watch stores what was entered (for each lifter, at each exercise, the reps
of each set, how long it took and whether its lifter had the watch on, and when
it or a sit-out was entered), and what nothing entered says: the exercise the
lifters chose, who has the watch on and the start of the set under way
(`workouts.h`).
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
who has entered the fewest. On a tie it is whoever entered the first set there;
before that set, whoever went first at the exercise the lifters did last; and
before any set, the first lifter. That order is read from the entries like the
rest, so it is the lifters' to choose by who starts. Everything else follows:

- Two lifters alternate from set 1, in the order they began.
- A lifter alone takes every turn.
- A lifter with more sets than the other finishes them alone. Deadlift at 1x5
  for one and 3x5 for the other goes Ruth, Chloe, Chloe, Chloe.
- At an exercise one lifter's planned workout lacks, the other lifts alone.
- When nobody has a set left at the exercise, the next one is under way.
- An exercise left part-done for a chosen one keeps its sets, and is under way
  again when the chosen one is done and no earlier one has sets left.

A pair's workout of 30 sets is 64 presses: two to start, two for each set and
two to finish. Where the wearer has to be chosen, an Up or a Down comes too.

**A set's start and end** (`workouts_start_set`). The set under way is the one
started, while it is still its lifter's next at the exercise under way. Either
lifter with a set left there can start theirs (`workouts_turn_of_lifter`), and
the turn is then theirs until it is ended or cancelled; until then nothing else
can change. A set is kept with how many seconds it took, or that it isn't
known: under 5 seconds is a set entered after the fact, and over 255 one whose
end was forgotten. Nor is it known for a set whose entry had to be moved
(below), because another entry was made in the same second or the watch's clock
was set back, or for one a clock set back leaves starting before the last set's
entry or the workouts' start: its seconds would lie over time it was not done
in. No time is ever made up for any of them, and changing the reps later leaves
it as it is. A clock set forward, or a little back, during a set can't be told
from a longer or shorter one: the watch has no other clock, so it keeps what
that one says, up to 255 seconds. It is kept too whether its lifter had the
watch on as it was started, which is not known in workouts started by an
earlier build until somebody says who has it on.

**The wearer** (`workouts_wearer`). Whoever the lifters last said, and never
anybody unasked but a lifter alone, since what the watch measures is the
wearer's. The question starts there, or before the workouts start, at the last
wearer's name in any session (`state_wearer_to_offer`), and at nobody when no
lifter has that name. A set can be kept as worn by its lifter with its time not
known: what was measured during it is theirs only where both are known.

**The rest** (`rest.c`). A lifter's rest runs from the end of their own last
set, at whichever exercise, to the start of their next; the other lifter's set
is part of it. Rested enough is 3 minutes after a set that reached its reps or
went past them and 5 minutes after one that fell short, compiled in: the watch
can't tell StrongLifts' easy set, 90 seconds, from a hard one, so it has no
shorter signal than the count. Resting is not a state: every button does what it
does without it. The rest before a set already entered is shown only when the
set was timed, since otherwise its start is not known.

**The vibration** (`rest-vibration.c`). The watch vibrates once, two short
pulses, at the moment the lifter whose turn it is has rested enough. A turn
that arrives with the rest already over gets none: someone has just pressed
Select. Nothing vibrates while a set is under way or before a lifter's first
set, and there is no setting to turn it off.

- While the app is open the vibration comes from a timer, whichever screen is
  on top.
- When the app was left, a vibration at least 30 seconds ahead (Pebble's floor
  for a wakeup) is also a wakeup: it starts the app again on the turn and
  vibrates. Nearer than that, it comes only if the app is open.
- Every change to the workouts cancels both and schedules the vibration now
  due, if any: a set started, ended or cancelled, a sit-out, reps changed, an
  entry taken back, an exercise chosen. Finishing,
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
one they were made in (`workouts_next_entry`), which is the timeline's.

**Changing what was entered.** Until the workouts finish, the reps of any set
can be changed (`workouts_change_reps`), its times staying, and any entry taken
back (`workouts_take_back_entry`): the lifter's sets after it at the exercise
move up one, keeping their times. An entry is known by its time as well as its
place, so one already taken back is refused. Taking back the latest entry makes
its exercise the one under way. Taking back an earlier one leaves the exercise
under way as it is, though an exercise before it then has a set left. In both
the exercise is chosen when the turn rule would give another.

**The timeline** (`timeline.c`). The start, the entries as made, the turn now,
the turns to come in the order the turn rule gives them if every set is entered,
and the finish, with a heading wherever the exercise changes. It is made from
the session and the workouts again after every change and never stored. What
each press does to it is `timeline-view.c`'s, and what a press changes in the
workouts `state_do`'s.

**Leaving during a set.** Holding Back leaves the app, but its press comes
first, and cancels the start. So a start cancelled is persisted, and the wakeup
of the rest vibration scheduled, only 3 seconds later or at the next press
(`state_confirm_set_start_cancelled`): an app closed before then finds the set
still under way. The vibration while the app stays open is scheduled at once.

**Finishing.** Each workout runs from the Start press to the last set entered,
whenever Finish is pressed. Finish with no set entered by anyone keeps
nothing and goes back to the start. More than twelve hours after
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

**The heart rate goes with the finished workout,** in the same message
(`finished-workout-wire.h`, version 3), so the phone's one answer covers both.
Each lifter is sent only what was read while they had the watch on. The message
is then up to 1,755 bytes, past the 636 AppMessage guarantees: the app opens the
largest outbox there is up to that, and leaves the heart rate out of a message
it does not fit rather than hold the sets back.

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

The words are `src/c/session-text.c`'s and `src/c/workouts-text.c`'s. Text too
wide for its line is set smaller or worded shorter, never below Gothic 18 but
for the plates and an exercise's 8 sets of reps: a load keeps its number large
and takes its unit and reps smaller, and a row drops the unit, which the card
has. Only a name is ever cut, in a row beside the heaviest loads.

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
  of its session: the reps of each set, and beside them when it was entered and
  how long it took, as far as the watch sent it.
- `written`: the ids of the workouts the page has written, of the sessions
  still in `sent`.

What trims it: a session leaves `sent` when a workout of a later one arrives
(the watch holds one session at a time and has moved on), and beyond the latest
8 (`Session.MAX_SENT`), which bounds it for a phone no workout ever comes back
to. An older session with no workout yet is kept within those 8: it may still be
under way on the watch after the page has saved another. `waiting` shrinks only
when the page says a workout is written, or that the user removed it there, and
`written` with `sent`. A write `localStorage` refuses, as a full one does,
throws: the watch is not answered and keeps the workout.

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
  exercise than the lifter was asked for, a set of more than 99 reps, or a set
  where the lifter or the session has no such exercise. The watch
  enters none of these, so the two ends hold different sessions under one id;
  it is not answered or kept, as above.

At the watchapp's start the phone sends the last session sent
(`FinishedWorkout.sessionToSend`), from the table or from the records alike,
unless it holds a finished workout of it: the watch has then finished it.
Nothing here writes to a record: the page does.

Records an earlier build stored still decode (`PhoneSettings.decodeStored`):

- A waiting workout with no set times: each set's time is `null`. A time that
  can't be read is `null` too, and never costs the reps.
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

| Key     | Holds                                                                                                                                                                                                                                                          | Written                                                                                                                                           |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1       | Nothing this build reads: an earlier build's table of weights                                                                                                                                                                                                  | Never                                                                                                                                             |
| 2       | The session, as its 206 wire bytes                                                                                                                                                                                                                             | When a session is taken                                                                                                                           |
| 3       | The progress, 26 bytes: a version, the session's id, under way or finished, when the workouts started, for each lifter whether the phone has their finished workout, the exercise chosen, who has the watch on, and the set under way with when it was started | At start, at finish, when a set is started, ended or cancelled, when the exercise chosen or the wearer changes, and at each answer from the phone |
| 4       | The first lifter's workout, 229 bytes: a version, then for each exercise the sets entered, their reps, when, how long they took and whether the watch was on their lifter, and a sit-out                                                                       | At start, and when an entry of that lifter's is made, changed or taken back                                                                       |
| 5       | The second lifter's workout, the same                                                                                                                                                                                                                          | At start, and when an entry of that lifter's is made, changed or taken back                                                                       |
| 6       | The id of the wakeup for the rest vibration, 4 bytes; absent when no wakeup is scheduled                                                                                                                                                                       | At every change to the workouts                                                                                                                   |
| 7       | The id of the session the lifter refused for these workouts, 8 bytes; absent when none is                                                                                                                                                                      | When the lifter answers "keep"                                                                                                                    |
| 8       | The last wearer's name, 12 bytes, whatever session it was in                                                                                                                                                                                                   | At start, and when the wearer changes                                                                                                             |
| 9 to 16 | The heart rate trace in 8 parts, 221 bytes each: a version, when the workouts started, 192 samples and whose each is; absent until there is a reading in it                                                                                                    | Once a minute while readings come, at finish, and when the app closes                                                                             |

Every entry is persisted as it is made: a set entered or its reps changed, a
sit-out or an entry taken back writes the one lifter's workout it changes. The
layouts of keys 3 to 5 are `src/c/workouts-persisted.h`'s, each within the 256
bytes one persist value holds. The progress an earlier build persisted is read
as nothing where it ends, so an update mid-workout keeps every set entered: 17
bytes under version 3, no wearer known and no set under way, 16 under version 2,
no exercise chosen either, and 14 under version 1, no workout on the phone
either. An earlier build's workout, 168 bytes with no version, is read with how
long its sets took and who had the watch on not known. Key 6 is
`rest-vibration.c`'s, numbered in `state.h`. Workouts not started are not
persisted: keys 3 to 5 and 7 are deleted when a session is taken and when Finish
finds no set entered. At start the workouts are read only under the progress of
the session held, and whole: a value that is missing, is another session's or
holds what the session does not ask for leaves workouts not started, and when it
is a lifter's workout under good progress that is logged.

The end of a set is two writes, the lifter's workout and then the progress,
which had its start. A restart between them, or a second write refused, finds
the set entered and its start still there: the start names its set, and one
whose set is entered is passed over (`workouts_started_set`).

The heart rate (`heart-rate-trace.c`) is a sample every 5 seconds from the
start, each marked with who had the watch on, for the first 2 hours and 8
minutes. It is written once a minute, not at every sample, so a crash loses at
most a minute of it. Its keys are deleted with the workouts', and a part that is
not of these workouts costs only its own readings. While the app is closed
nothing is read, and those samples say so.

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

`FinishedWorkout`, watch to phone: 219 bytes and one more for each heart rate
sample, so up to 1,755, laid out in `src/c/finished-workout-wire.h`. A version
byte, the session's id, the lifter's index, when the workouts started and when
the last set was entered (seconds since the epoch, low byte first), then for
each of the 6 exercises a count of sets and each one's reps, then in the same
places each set's time: the seconds from the start to its entry, two bytes, low
byte first, and the seconds it took, 0 when the watch doesn't know. Last the
heart rate: the seconds from one sample to the next, how many samples there are,
two bytes, low byte first, and each one's beats per minute, 0 where there was no
reading of this lifter. The session's id and the lifter's index are the finished
workout's id: the phone kept the session, and finds the exercise ids there.
`FinishedWorkout.decodeWatchMessage` refuses another length or version and a
lifter, count or reps past its cap. It reads versions 1 and 2 as well, which a
watch not updated yet sends: version 1 is the same without the times or the
heart rate, 72 bytes, and version 2 without the heart rate, 216. The watch asks
for an outbox of `FINISHED_WORKOUT_WIRE_OUTBOX_SIZE` of the longest message,
1,763 bytes, and takes the largest there is up to that.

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
- **Fonts sit at different heights in their boxes.** `views/text-line.c` places
  a line by the top of its capitals, from offsets measured on emery's own fonts;
  a font not in its table is drawn in the wrong place.
- **A `Timeline` is over 2 KB,** more than the stack has to spare: the window
  keeps it on the heap.
- **The watch's milliseconds are not in step with its seconds.** Two
  `time_ms` readings a moment apart can differ by a second either way, so the
  second for which a window that has just appeared ignores Select
  (`windows/appear-guard.c`) runs on an `AppTimer`, not on the clock.
- **The tick service holds one handler for an app.** `ticks.c` is the only
  subscriber: a tick a minute for the clock, and a tick a second only while
  the timeline is on top. A window that subscribed
  on its own would stop the clock.
- **A wakeup that comes due while the app is open starts nothing.** The app
  subscribes to no wakeup handler, so the timer is the one vibration then.
- **One window is at the bottom of the stack at a time** (`phase_window_show`):
  the no-session, the timeline or the finished window, each replacing the
  others, so Back from any of them, at now on the timeline, leaves the app.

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
  line: an example for each line of the turn rule, starting a set and
  cancelling it, who has the watch on, choosing an exercise, sitting out,
  changing reps, taking back, finishing and the time-out; and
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
- `timeline-view.test.ts` presses the buttons: `timeline-view.c` with `state.c`
  behind it, through `state-driver.c`, an example for each thing a press does,
  that no number of fast presses after the last set finishes the workouts, that
  nobody is the wearer until chosen, and over generated sessions and presses,
  that opening the app again shows the same stop and set under way, and that two
  presses a set enter them all.
- `rest.test.ts` drives the rest (`rest.c`) through the same driver: an
  example for each sentence of the rule, and over generated sessions and
  presses, the rest and the moment of the vibration against the entries the
  watch took, and both back as they were once an entry is taken back.
- `workouts-text.test.ts` drives the words of the timeline, the plates' and the
  rest's among them, and of the finished screen (`workouts-text.c`) through the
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
