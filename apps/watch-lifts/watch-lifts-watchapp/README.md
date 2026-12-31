# watch-lifts-watchapp

WatchLifts, a Pebble watchapp for a barbell program: the phone sends it a
session, the one or two lifters sharing a bar and, at each exercise, the load
and the sets and reps each is asked for, and the lifters enter their sets on
the wrist, going in the order they choose. It is C for the watch and PebbleKit JS for
the phone, which opens the settings page and sends the watch the session it
saves. The watch counts each lifter's rest and vibrates when it has been long
enough, and sends each finished workout to the phone, which keeps it until the
lifter has checked it on the settings page and saved it to their record.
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

One window (`windows/log-window.c`) shows the workouts as a log that unfolds: a
line for each thing that has happened, and at its end what can be chosen now. A
choice is the log's next stop: Up and Down move through them, Select takes one,
it becomes a line of the log, and what follows unfolds. No set to come is listed
but the next. The line at the top has the time and the heart rate. The screen
is emery's 200 x 228. No text is grey, which is too light to read on the
watch's display: what labels a line, or is past, is black in regular type beside
the bold of what it labels. The text in colour is white on a set or warm-up
under way, the red reps of a set that fell short, the blue of a new plan and
"on the phone" in dark green.

| Word               | What it is                                                                                                   | What it is not                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| session            | The planned workouts of the one or two lifters sharing a bar, as the phone sends them: one list of exercises | A workout: nothing in it is performed                                        |
| workout            | One lifter's sets as entered                                                                                 | Shared: two lifters, two workouts                                            |
| enter, entered set | Putting a set on the watch, and the set once there. Strength's word ("the reps entered")                     | "Record", which here is a person's FHIR record. "Log", which is the screen's |
| turn               | Whose set is offered next, at which exercise and which of theirs                                             | Stored, or the only set that can be started                                  |
| plan               | The session as the watch shows it before the start, and on the log's first line                              | The workouts                                                                 |
| log                | What has happened in the workouts, a line each, with what can be chosen at its end (`workout-log.h`)         | Stored. `APP_LOG`, the developer's                                           |
| choice             | One thing Select can do at the end of the log                                                                | A line, until it is taken                                                    |
| stop               | One place Up and Down go to: a line, a choice, or a part of a long plan                                      | Stored                                                                       |
| set under way      | The set its lifter has started, in turn or not, until it is ended, sat out or cancelled                      | A state apart from the turn                                                  |
| take back          | Remove an entry, as if it had not been entered. "Undo" on the screen                                         | Changing the reps of a set                                                   |
| sit out            | A lifter takes no more turns at the exercise under way                                                       | Skipping the exercise for both                                               |
| warm-up            | A lifter's own time warming up before their first set at an exercise, started and ended as a set is          | A set: nothing in it is counted, and it is no warm-up set at a lighter load  |
| rest               | How long since a lifter's own last set or warm-up ended, against how long is enough                          | A countdown, or a state the watch is in                                      |
| wearer             | The lifter who has the watch on                                                                              | The lifter whose turn it is                                                  |

### The log

Beside the log is a bar: green at the end of the log, yellow back in it, grey
while the lifters only wait for the phone. Level with where they are is an icon
of what Select does there: an arrow starts something, a tick takes a choice or
gives an answer, three dots change something. An arrow head by Up and by Down
says each does something. Pale green is a choice, solid green a set under way and
yellow the past.

- **Up, Down** go a stop back and on. **Held**, Up goes to the heading before,
  and at the most to the plan, and Down to the end of the log.
- **Back** goes to the end of the log, then away from what is asked there, then
  to the first choice. From there it leaves the app, and nothing is lost by
  leaving.
- A press held where there is nothing to jump to counts as one.

The heading of the exercise stays under the top line while its sets slide past.
Back in the log, the rest of whoever is offered next takes the time's place in
the top line ("rest 1:42") while there is one.
Sizes, places and the highlight move together, there in about 115 ms, 4 px past
it, and still at 231. A press while they move goes on from where they were going,
and counts, so two quick presses on a set are always two.

**What is at its end** (`LogEnd`), in the order a workout goes:

1. **"Waiting for today's plan"** while the watch holds no session. It goes on by
   itself when one arrives.
2. **The plan:** every exercise with its sets and reps ("3x5", or "1x5, 3x5"
   where the lifters are asked for different ones) and both loads, over "Start".
   Nothing has started: this is for checking the weights. A plan of more than 3
   exercises goes up one at a time with Down before Start is reached.
3. **"Who has the watch on?"** over both lifters. The last wearer is chosen, by
   name, each time the lifters come to it. Where neither is them nobody is, and
   Select does nothing until Down goes to the first. The answer starts the
   workouts; that moment is each workout's start. A lifter alone is not asked, is the wearer,
   and starts the workouts at "Start".
4. **"Start with":** every exercise with its loads.
5. **"Who goes first?"** Both lifters' warm-ups and sets, the one the turn is
   offered to open as a card: their warm-up's ("Warm up"), with their first set
   one Down away. Starting either is the answer.
6. **The next set:** the card of whoever's turn it is, then the other lifter with
   their rest, then each other exercise with sets left ("switch to Bench Press"),
   then "Finish early". Either lifter's set can be started: the card opens for
   the one Up and Down are at. A card has the lifter and their rest running, the
   load and reps as the largest type, the weight that goes on each side of the
   bar ("45 a side") and which set of how many. Before a lifter's first set at
   the exercise their warm-up is over it, with their rest, the set's row then
   saying what they lift; once one lifter has warmed up the other's warm-up is
   offered, and Down passes it. A lifter who has entered a warm-up or a set
   there is offered none.
7. **A set under way:** the lifter, the load, the reps, the time, and what the
   other lifter does meanwhile: "resting 0:40", "next, 105 lb", "done here". A
   warm-up under way is the same with "Warm up" in place of the load and reps.
8. **"Next exercise"** once one is done, with "Finish early".
9. **"Every set is done"** over "Finish and save".
10. **Finished,** and where each lifter's workout is: "sending" until the phone
    has confirmed it keeps it, then "on the phone"; a lifter who entered no set
    has "no sets" and no workout.

**During a set** Up and Down count the reps one at a time, from those asked for:
up past them, to 99, and down to 0, a set attempted with no rep made. One Down
below 0 is "sit out". **Down held** goes straight there, and **Up held** from
there back to the reps asked for. Select ends the set and enters the reps, so two
quick presses enter a set done as asked, after the fact. Back cancels the start.
Leaving the app keeps it: the set is still under way when the lifters come back,
its time running on.

**During a warm-up** Up and Down do nothing: there is nothing to count. Select
ends it and Back cancels the start, as for a set, but Select does nothing in the
second after it starts, so a double press on the card does not end it as it
begins. A lifter's first set with no warm-up is then Down, Select, Select.

**Back in the log,** the line Up and Down are at opens:

- **A set** has the reps against those asked for, in red when they fell short,
  how long it took, or "not timed", and the rest before it. Select changes the
  reps, from the ones entered, under "change reps": the set keeps its time. One
  Down below 0 is "undo this set?", which takes it back, time and all. It can
  then be done again, as its lifter's last set there, unless they have since
  sat the exercise out.
- **A sit-out** can only be taken back: "undo sit-out?".
- **A warm-up** ("Salk warm-up") has how long it took ("took 1:01") and the
  rest before it, and can only be taken back: "undo warm-up?". Where taking it
  back offers it again, its lifter having no set there and its exercise then
  being the one under way (`workout_log_offers_warm_up_again`), the question
  says "to do it again".
- **Who wears the watch** is asked again by Select, with the wearer chosen, or
  nobody where that is not known, for the sets started from then on.
- **The plan** is all of it again.
- **"Cancel workout"**, above the plan once the lifters have got as far as an
  exercise and until the workouts are finished, is reached by going Up past the
  plan; the app never opens on it. Select asks "Cancel workout?".

Nothing in the log changes once the workouts are finished.

**Asked first.** "Finish early" asks "Finish with sets left?", over "Keep
lifting", "Finish and save" and "Cancel workout", which asks "Cancel workout?"
as the line above the plan does. "Discard them" asks "Discard for good?" and a
new plan "Drop this workout?". Each starts on the answer that keeps the
workouts. "Keep lifting", or Back, under "Cancel workout?" goes back to where it
was asked: the line above the plan, or the end of the log, nothing asked, from
"Finish with sets left?".

**Cancelling** drops the workouts under way, every set, sit-out and warm-up
entered, with the heart rate read, and keeps and sends nothing
(`state_cancel_workouts`). While a set or warm-up is under way the presses are
its own, so it is ended or cancelled first. The session held stays, with its
workouts not started, on the plan; a session waiting is taken in its place, as
"Take the new plan" takes it. It is what Finish with no set entered does. If the
workouts have timed out by the time "Cancel workout" is pressed, they are
finished and kept instead, as for "Take the new plan": a press made on a
question asked twelve hours ago never loses a workout.

**No run of Selects, however long, finishes, drops, cancels or discards
anything.** Select does nothing until a second has passed without it: when
"Finish and save" becomes the choice with every set done, when anything is
asked, when the lifter offered as the wearer becomes the choice, when a sit-out
or a warm-up is asked about, when a question closes without a press, when a
warm-up starts or is under way as the app opens, and when the answer becomes
"sit out", "undo this set?", "undo sit-out?" or "undo warm-up?". Each press
ignored starts the second again (`LogView`'s `ignores_select`). Up or Down to
another answer ends it.

**While finished workouts wait for the phone,** "Discard them" is under "Kept here
until the phone has them", for a phone that is never coming back; the watch is
the only place they are known to be. The lifters are not put on it. Discarding
leaves the watch waiting for a plan, unless a session arrived while the workouts
were under way, which is taken. Once every workout is on the phone nothing is
left to choose: the log says to save them to the records from there, and the next
session the phone sends replaces them.

**A new plan during a workout** takes over nothing. A blue mark after the time
says it is there, and "New plan arrived" is the last choice, below what the
lifters are at, which does not move. It asks "Drop this workout?". "Keep
lifting", or Back there, refuses it: the mark goes, and its choice stays. If yet
another arrives while that is asked, the question closes. If the
workouts have timed out by the time "Take the new plan" is pressed, they are
finished and kept instead.

**The weight a side** is half of what the load is over the bar, to the quarter
of the unit: "45 a side", "1.25 a side".

- The bare bar reads "empty bar", and a load lighter than the bar "less than
  the bar".
- A wording too wide for the line is shorter ("1.25/side", "below the bar"),
  then set in smaller type.

What the log's lines and choices are is decided in `workout-log.c`, what each
press does in `log-view.c`, and where everything is, still and moving, in
`log-layout.c`. None of them includes `pebble.h`, and the host tests drive them.
`views/` draws, and `state_do` does what a press asks for.

### The rules

The watch stores what was entered (for each lifter, at each exercise, the reps
of each set, how long it took and whether its lifter had the watch on, and when
it, a sit-out or a warm-up was entered and how long the warm-up took), and what
nothing entered says: the exercise the lifters chose, who has the watch on and
the start of the set or warm-up under way (`workouts.h`).
Whose turn it is, which exercise and which set are read from those every time
and never stored, so a restart can't land in a state the sets disagree with.

**The weight a side** (`session_load_per_side`). The watch works it out from
the session's bar and the lifter's load; the phone sends none. It is
`strength-core`'s `BarLoading` again in C, since the watch can't run it, and
`test/bar-loading.test.ts` holds the two together.

**The turn** (`workouts_turn`). The exercise under way is the one chosen, while
some lifter has a set left there, and otherwise the first, in the session's
order, at which some lifter has. At it, the turn is the lifter with sets left
who has entered the fewest, a warm-up before any set counting as half of one. On
a tie it is whoever entered the first set there, and before that set whoever
entered the first warm-up there; before either, whoever went first at the
exercise the lifters did last; and before any set, the first lifter. That order
is read from the entries like the rest, so it is the lifters' to choose by who
starts. Everything else follows:

- Two lifters alternate from set 1, in the order they began.
- After one lifter's warm-up the turn is the other's, at their warm-up; once
  both have warmed up, whoever warmed up first lifts first.
- A lifter who goes twice running is waited for until the other has as many.
- A lifter alone takes every turn.
- A lifter with more sets than the other finishes them alone. Deadlift at 1x5
  for one and 3x5 for the other goes Salk, Curie, Curie, Curie.
- At an exercise one lifter's planned workout lacks, the other lifts alone.
- When nobody has a set left at the exercise, the turn is at the next one, and
  the lifters are asked which to do.
- An exercise left part-done for a chosen one keeps its sets, and is under way
  again when the chosen one is done and no earlier one has sets left.

A pair's workout of 5 sets each at 3 exercises is 66 presses at least: two to
start, one for each exercise, two for each set and one to finish.

**A set's start and end** (`workouts_start_set`). The set under way is the one
started, while it is still its lifter's next at the exercise under way. Either
lifter with a set left there can start theirs (`workouts_turn_of_lifter`), and
the turn is then theirs until it is ended or cancelled; until then nothing else
can change. A set is kept with how many seconds it took, or that it isn't
known: under 5 seconds is a set entered after the fact, and over 255 one whose
end was forgotten. Nor is it known for a set whose entry had to be moved
(below), because another entry was made in the same second or the watch's clock
was set back, or for one a clock set back leaves starting before the last set
or warm-up was entered, or before the workouts' start: its seconds would lie
over time it was not done in, and over another's. No time is ever made up for any of them, and changing the reps later leaves
it as it is. A clock set forward, or a little back, during a set can't be told
from a longer or shorter one: the watch has no other clock, so it keeps what
that one says, up to 255 seconds. It is kept too whether its lifter had the
watch on as it was started, which is not known in workouts started by an
earlier build until somebody says who has it on.

**A warm-up** (`workouts_start_warm_up`) is started and ended the same way, by
a lifter before their first set at the exercise under way, one each there
(`workouts_can_warm_up`). It is under way as a set is (`StartedSet`'s
`is_warm_up`), and nothing else changes until it is ended or cancelled. It is
kept with how long it took, up to an hour, or that it isn't known, as a set's
is, a clock set back around it included; never with reps or a load. A warm-up alone is no workout: Finish with no
set entered keeps nothing.

**The wearer** (`workouts_wearer`). Whoever the lifters last said, and never
anybody unasked but a lifter alone, since what the watch measures is the
wearer's. The question starts there, or before the workouts start, at the last
wearer's name in any session (`state_wearer_to_offer`), and at nobody when no
lifter has that name. A set can be kept as worn by its lifter with its
time not known: what was measured during it is theirs only where both are known.

**The rest** (`rest.c`). A lifter's rest runs from the end of their own last
set, or of a warm-up since, at whichever exercise, to the start of their next
set or warm-up; the other lifter's set is part of it. A rest after a warm-up is
never long enough: it reads "rest", never "rested". Rested enough is 3 minutes
after a set that reached its reps or went past them and 5 minutes after one that
fell short, compiled in: the watch can't tell StrongLifts' easy set, 90 seconds,
from a hard one, so it has no shorter signal than the count. Resting is not a
state: every button does what it does without it. The rest before a set or
warm-up already entered is shown only when it was timed, since otherwise its
start is not known.

**The vibration** (`rest-vibration.c`). The watch vibrates once, three long
pulses, at the moment the lifter whose turn it is has rested enough. A turn that
arrives with the rest already over gets none: someone has just pressed Select.
Nothing vibrates while a set or warm-up is under way, after a warm-up or before
a lifter's first set, and there is no setting to turn it off.

- While the app is open the vibration comes from a timer.
- When the app was left, a vibration at least 30 seconds ahead (Pebble's floor
  for a wakeup) is also a wakeup: it starts the app again on the turn and
  vibrates. Nearer than that, it comes only if the app is open.
- Every change to the workouts cancels both and schedules the vibration now
  due, if any: a set or warm-up started, ended or cancelled, a sit-out, reps
  changed, an entry taken back, an exercise chosen. Finishing,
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
one they were made in (`workouts_next_entry`), which is the log's.

**Changing what was entered.** Until the workouts finish, the reps of any set
can be changed (`workouts_change_reps`), its times staying, and any entry taken
back (`workouts_take_back_entry`): the lifter's sets after it at the exercise
move up one, keeping their times. An entry is known by its time as well as its
place, so one already taken back is refused. Taking back the latest entry makes
its exercise the one under way, and so does taking back an earlier one while the
next exercise is not chosen yet. Otherwise the exercise under way stays, though
one before it then has a set left. In each the exercise is chosen when the turn
rule would give another.

**The log** (`workout-log.c`). The plan, the wearer, the entries as made with a
heading wherever the exercise changes, and the finish. It is made from the
session and the workouts again after every change and never stored; what is asked
at its end is all the view adds. The lifters are at an exercise
(`workouts_exercise_under_way`) while a set is under way there, or the turn is at
the one they chose or did the last thing at. Once that one is done they choose the next.

**Leaving during a set.** Holding Back leaves the app, but its press comes
first, and cancels the start. So a start cancelled is persisted, and the wakeup
of the rest vibration scheduled, only 3 seconds later or at the next press
(`state_confirm_set_start_cancelled`): an app closed before then finds the set
still under way. The vibration while the app stays open is scheduled at once.

**Finishing.** Each workout runs from the Start press to the last set entered,
whenever Finish is pressed. Finish with no set entered by anyone keeps
nothing and goes back to the plan. More than twelve hours after
Start, workouts still under way finish themselves the same way, at the app's
start or at the next press, ending at the last set entered: a set is never
entered the next day against yesterday's start.

**A session arriving.** The phone sends its session whenever the watchapp
starts, until it holds a finished workout of it, so most arrivals are the
session already held, and change nothing. **Workouts the watch holds the only
copy of are never replaced without a press**: another session replaces the
one held freely only while nobody has pressed start, or once every finished
workout is on the phone.

- While workouts are under way the session waits (`s_waiting_session`), and the
  watch says so, as above. A session the lifter refused is remembered by its id,
  so the phone sending it again at every start puts up no mark; a session with
  another id does.
- While finished workouts wait for the phone, another session changes nothing
  and is not kept waiting: the phone sends it again at the next start. No
  press takes it but discarding the workouts. A discard takes the session that
  arrived while they were under way, when there is one. Otherwise the watch holds no session afterwards: the phone may have the
  workouts with only its answer lost, and the same session started again would
  be finished under the same workouts' ids, so the phone decides, and sends
  the session again only while it holds no finished workout of it.
- Finish with no set entered leaves no workouts to keep, and takes a waiting
  session.

The waiting session is not persisted: the phone sends it again at the next
start. When the phone sends the session held again, none is waiting any more.

**The heart rate goes with the finished workout,** in the same message
(`finished-workout-wire.h`, version 4), so the phone's one answer covers both,
and so does each timed warm-up, the span of the heart rate over it.
Each lifter is sent only what was read while they had the watch on, up to the
last set's entry: a warm-up after it, before Finish, is sent with no heart rate
over it, and no set follows it, so nothing of it is written. The message
is then up to 1,779 bytes, past the 636 AppMessage guarantees: the app opens the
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

The words are `src/c/session-text.c`'s, `src/c/workouts-text.c`'s and the
views'. Text too wide for its line is set smaller or worded shorter, never below
Gothic 18 but for the weight a side: a load keeps its number large and takes its unit
and reps smaller, and a line with both lifters' loads drops the unit, which the
card has. Only a name is ever cut, beside loads or a rest.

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
  how long it took, as far as the watch sent it, and when the lifter's timed
  warm-up at each exercise ended and how long it took.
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
  The watch keeps the workout and says "sending"; discarding it there is the
  way out.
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
  can't be read is `null` too, and never costs the reps. So is a warm-up, in a
  workout kept with none.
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

| Key     | Holds                                                                                                                                                                                                                                                                     | Written                                                                                                                                                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1       | Nothing this build reads: an earlier build's table of weights                                                                                                                                                                                                             | Never                                                                                                                                                        |
| 2       | The session, as its 206 wire bytes                                                                                                                                                                                                                                        | When a session is taken                                                                                                                                      |
| 3       | The progress, 26 bytes: a version, the session's id, under way or finished, when the workouts started, for each lifter whether the phone has their finished workout, the exercise chosen, who has the watch on, and the set or warm-up under way with when it was started | At start, at finish, when a set or warm-up is started, ended or cancelled, when the exercise chosen or the wearer changes, and at each answer from the phone |
| 4       | The first lifter's workout, 253 bytes: a version, then for each exercise the sets entered, their reps, when, how long they took and whether the watch was on their lifter, a sit-out, and a warm-up with when it ended and how long it took                               | At start, and when an entry of that lifter's is made, changed or taken back                                                                                  |
| 5       | The second lifter's workout, the same                                                                                                                                                                                                                                     | At start, and when an entry of that lifter's is made, changed or taken back                                                                                  |
| 6       | The id of the wakeup for the rest vibration, 4 bytes; absent when no wakeup is scheduled                                                                                                                                                                                  | At every change to the workouts                                                                                                                              |
| 7       | The id of the session the lifter refused for these workouts, 8 bytes; absent when none is                                                                                                                                                                                 | When the lifter answers "keep"                                                                                                                               |
| 8       | The last wearer's name, 12 bytes, whatever session it was in                                                                                                                                                                                                              | At start, and when the wearer changes                                                                                                                        |
| 9 to 16 | The heart rate trace in 8 parts, 221 bytes each: a version, when the workouts started, 192 samples and whose each is; absent until there is a reading in it                                                                                                               | Once a minute while readings come, at finish, and when the app closes                                                                                        |

Every entry is persisted as it is made: a set entered or its reps changed, a
sit-out or an entry taken back writes the one lifter's workout it changes. The
layouts of keys 3 to 5 are `src/c/workouts-persisted.h`'s, each within the 256
bytes one persist value holds. The progress an earlier build persisted is read
as nothing where it ends, so an update mid-workout keeps every set entered: 26
bytes under version 4, never with a warm-up under way, 17 under version 3, no
wearer known and no set under way, 16 under version 2, no exercise chosen
either, and 14 under version 1, no workout on the phone either. An earlier
build's workout is read with no warm-up entered: 229 bytes under version 2, and
168 with no version, read with how long its sets took and who had the watch on
not known too. Key 6 is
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

`FinishedWorkout`, watch to phone: 243 bytes and one more for each heart rate
sample, so up to 1,779, laid out in `src/c/finished-workout-wire.h`. A version
byte, the session's id, the lifter's index, when the workouts started and when
the last set was entered (seconds since the epoch, low byte first), then for
each of the 6 exercises a count of sets and each one's reps, then in the same
places each set's time: the seconds from the start to its entry, two bytes, low
byte first, and the seconds it took, 0 when the watch doesn't know. Then the
lifter's warm-up at each exercise: the seconds from the start to its end and the
seconds it took, two bytes each, low byte first, all 0 where they took none or
its time isn't known. Last the heart rate: the seconds from one sample to the
next, how many samples there are, two bytes, low byte first, and each one's
beats per minute, 0 where there was no reading of this lifter. The session's id
and the lifter's index are the finished workout's id: the phone kept the
session, and finds the exercise ids there. `FinishedWorkout.decodeWatchMessage`
refuses another length or version and a lifter, count or reps past its cap. It
reads versions 1 to 3 as well, which a watch not updated yet sends: version 1 is
the same without the times, the warm-ups or the heart rate, 72 bytes, version 2
without the warm-ups or the heart rate, 216, and version 3 without the warm-ups,
219 and the samples. The watch asks for an outbox of
`FINISHED_WORKOUT_WIRE_OUTBOX_SIZE` of the longest message, 1,787 bytes, and
takes the largest there is up to that.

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
- **A `LogView` is over 2 KB,** more than the stack has to spare: the window
  keeps it, and the three `LogLayout`s, on the heap.
- **The watch's milliseconds are not in step with its seconds.** Two
  `time_ms` readings a moment apart can differ by a second either way, so the
  second for which Select is ignored
  (`windows/appear-guard.c`) runs on an `AppTimer`, not on the clock.
- **The tick service holds one handler for an app.** `ticks.c` is the only
  subscriber: a tick a minute for the clock, and a tick a second only while
  something on the screen counts seconds. Another subscriber would stop the
  clock.
- **A wakeup that comes due while the app is open starts nothing.** The app
  subscribes to no wakeup handler, so the timer is the one vibration then.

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
- `bar-loading.test.ts` compares `session_load_per_side`, as
  `session_text_format_quarters` writes it, with `strength-core`'s
  `BarLoading`, through `bar-loading-driver.c`, at every load the wire carries
  in both units: on the common bar, on a bar of no weight, and on generated
  bars.
- `session-text.test.ts` drives the session's words (`session-text.c`) through
  `session-text-driver.c`.
- `workouts.test.ts` drives `workouts.c` and `workouts-persisted.c` through
  `workouts-driver.c`, one scenario (a session, then presses) per command line:
  an example for each line of the turn rule, starting a set and cancelling it, a
  warm-up, who has the watch on, choosing an exercise, sitting out, changing
  reps, taking back, finishing and the time-out; and properties over generated
  sessions and presses, warm-ups among them, against the rule written again in
  TypeScript (`workouts-model.ts`, which the log's, the rest's and the finished
  workout's tests share). The turn is the rule's after any presses, the session
  order's while no exercise is chosen, and never a lifter's with no set left;
  what is held is the entries standing and nothing else; taking each entry back
  from the latest restores exactly the workouts and the turn before it, whatever
  the clock said; and the persisted workouts come back from their bytes as they
  were, each within one persist value, the progress and workouts of earlier
  versions among them.
- `workout-log.test.ts` drives `workout-log.c` through `state-driver.c`: what is at
  the end of the log at each point of a workout; over generated sessions and
  presses, every entry as made under its heading and then only what can be done;
  that a session waiting adds the last choice and nothing else; and that the
  largest session, its exercises taken in turns, fits.
- `log-view.test.ts` presses the buttons, with `state.c` behind them: an example
  for each thing a press does, and over generated sessions and presses, that no
  run of Selects finishes, drops or discards the workouts, that a session
  arriving leaves the lifters where they are, that opening the app again shows
  the same end of the log and set under way, and that one run of Selects enters
  every set.
- `log-layout.test.ts` measures the screen: that what the cursor is on is in
  sight after any presses, that a session arriving moves nothing, and that the
  way to a new place is there, past it by 4 px and still when it should be.
- `rest.test.ts` drives the rest (`rest.c`) through the same driver: an
  example for each sentence of the rule, a warm-up's among them, and over
  generated sessions and
  presses, the rest and the moment of the vibration against the entries the
  watch took, and both back as they were once an entry is taken back.
- `workouts-text.test.ts` drives the words of the log, those of the weight a
  side and the rest among them (`workouts-text.c`), through the same driver.
- `state.test.ts` runs `state.c` through `state-driver.c`: the session kept
  across a restart under persist key 2, the same session arriving again, key 1
  left alone; each entry persisted as it is made, under the one key it
  changes; the same turn after a restart; and what another session does:
  taken before the start, waiting while workouts are under way, answered once
  refused, and never replacing finished or timed-out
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
  memory. `log-driver.ts` builds it for the three tests of the log.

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
