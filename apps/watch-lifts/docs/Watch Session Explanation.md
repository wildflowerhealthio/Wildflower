# Watch Session Explanation

How a workout is planned on the phone, entered on the wrist and handed back: the model behind the watch track of #1899, in #1900 (the session), #1901 (sets on the wrist), #1902 (rest) and #1903 (the finished workout).

**This is a proposal.** Nothing here is built. It is written as the thing itself so it can be corrected before it is, and the questions at the end are open. The declarations are at their real paths, marked `SKETCH`; they compile and nothing defines them. Each PR that builds a part makes that part true or rewrites it.

| Read                                                                                                                           | For                                                              |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| [`session.h`](../watch-lifts-watchapp/src/c/session.h), [`session-wire.h`](../watch-lifts-watchapp/src/c/session-wire.h)       | The session, its caps, the bytes the phone sends                 |
| [`workouts.h`](../watch-lifts-watchapp/src/c/workouts.h)                                                                       | Sets entered, the turn rule, taking back, sitting out, finishing |
| [`rest.h`](../watch-lifts-watchapp/src/c/rest.h)                                                                               | The rest rule                                                    |
| [`finished-workout-wire.h`](../watch-lifts-watchapp/src/c/finished-workout-wire.h)                                             | The bytes the watch sends, and the phone's answer                |
| [`state.h`](../watch-lifts-watchapp/src/c/state.h), its last block                                                             | The persist keys, and what a session arriving does               |
| [`session.ts`](../watch-lifts-core-js/src/session.ts), [`finished-workout.ts`](../watch-lifts-core-js/src/finished-workout.ts) | The phone's side, ES5                                            |
| [`workout-submission.ts`](../watch-lifts-core-js/src/workout-submission.ts)                                                    | A finished workout as `PlannedWorkout.submit`'s inputs           |

## The model

**The phone sends a session; the watch fills in one workout per lifter; the phone gets each workout back.**

The watch stores only what was entered: for each lifter, at each exercise, the reps of each set and when it was entered. Whose turn it is, which exercise and which set are read from that every time, never stored. So there is no "advance": taking an entry back puts the turn back where it was, and a restart can't land in a state the sets disagree with.

| Name               | What it is                                                                                                                                              | What it is not                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| session            | The planned workouts of the one or two lifters sharing a bar, as the phone sends them: one list of exercises, and at each what each lifter is asked for | A workout: nothing in it is performed                                          |
| workout            | One lifter's sets as entered. What Strength writes as one `WorkoutProcedure`                                                                            | Shared: two lifters, two workouts                                              |
| planned exercise   | Sets × reps at a load, for one lifter at one exercise of the session. Strength's `PlannedWorkout.Exercise`, less its history                            | The `ExerciseRequest`: that stays on the phone                                 |
| enter, entered set | Putting a set on the watch, and the set once there. Strength's word ("the reps entered")                                                                | "Record", which here is a person's FHIR record. "Log", which in C is `APP_LOG` |
| turn               | The set to enter next: exercise, lifter, set number                                                                                                     | Stored                                                                         |
| take back          | Remove the latest entry, as if it had not been entered                                                                                                  | An edit of an earlier set                                                      |
| sit out            | A lifter takes no more turns at the exercise under way                                                                                                  | Skipping the exercise for both                                                 |
| rest               | How long since the lifter whose turn it is entered their own last set, against how long it should be                                                    | A countdown, or a state the watch is in                                        |
| finished workout   | One lifter's workout once Finish is pressed, on its way to the phone                                                                                    | Written to the record: the page does that                                      |

**Ids stay on the phone.** The page mints an id for each session. The watch names lifters and exercises by their index in the session and sends back the session's id, the lifter's index and the reps by exercise index. The phone reads the exercise ids from the session it kept. The page needs more than exercise ids to write a workout (the Patient, and the `ExerciseRequest` each exercise was performed against), far more than fits a 256-byte message, so the phone has to remember the session anyway; the indexes then cost nothing. The ids the page mints for what it writes use the same indexes, so they stay short whatever an exercise is called.

**The phone keeps every session it has sent** (`Session.Sent`), by id, not only the latest. The page saving a second session while the first is still on the watch loses nothing: the first's workouts find their session when they arrive. A session is forgotten when a workout of a later one arrives, since the watch holds one session at a time and has moved on. Each workout then waits with its own copy of its session until the page has written it.

**Messages.** The manifest's `messageKeys` become these three, and `Weights` goes.

| Key                       | Direction     | Bytes | When                                                                              |
| ------------------------- | ------------- | ----- | --------------------------------------------------------------------------------- |
| `Session`                 | phone → watch | 206   | The page saves, and whenever the watchapp starts                                  |
| `FinishedWorkout`         | watch → phone | 72    | Once per lifter on Finish, one at a time, and again at every start until answered |
| `FinishedWorkoutReceived` | phone → watch | 9     | Once the workout is in the phone's `localStorage`, or was already written         |

Caps: 2 lifters, 6 exercises, 8 sets, 99 reps, loads to 999.5 in halves, names of 11 and 19 bytes. The inbox opens at 214 bytes, over AppMessage's guaranteed 124, as FHIR Sync for Pebble's 256 is.

## On the wrist

The screen is 200 × 228. Every screen keeps the title bar and the clock and heart-rate bar of today's app. **Back always leaves, and nothing is lost by leaving.** No screen takes a long press of Up or Down.

A pair's StrongLifts workout is 30 sets: 32 presses, start and finish included.

### No session yet

```text
+-------------------------+
| WatchLifts              |
+-------------------------+
|                         |
|  No session yet.        |
|                         |
|  Open WatchLifts'       |
|  settings on the phone  |
|  and send today's       |
|  session.               |
|                         |
+-------------------------+
| 17:02             HR 64 |
+-------------------------+
```

No button but Back does anything.

### Session received

```text
+-------------------------+
| Ruth and Chloe          |
+-------------------------+
| Squat             5x5   |
|   Ruth 60    Chloe 65   |
| Bench Press       5x5   |
|   Ruth 50    Chloe 55   |
| Bent Over Row     5x5   |
|   Ruth 50    Chloe 55   |
|                         |
| lb, 45 bar              |
|      Select: start      |
+-------------------------+
| 17:02             HR 64 |
+-------------------------+
```

- **Select** starts the workouts; that moment is each workout's start.
- **Up, Down** scroll when the list is longer than the screen.

Where the lifters' sets × reps differ, each is written after its load ("Ruth 85 1x5").

### An exercise, two lifters

```text
+-------------------------+
| Squat                   |
+-------------------------+
|#RUTH           set 3/5 #|
|#  60 lb x 5            #|
|#  7.5/side   rest 1:42 #|
+-------------------------+
| Chloe          set 3/5  |
|   65 lb x 5             |
|   10/side    load next  |
+-------------------------+
| 17:20             HR 96 |
+-------------------------+
```

Each lifter has a half of the screen and keeps it for the whole workout; the first lifter is on top. The half of the lifter whose turn it is is filled with colour (`#`), and its load line is the largest type on the screen. The other half is what to load next: when that lifter has no set left at this exercise it reads "done", and names the next exercise and their load there.

- **Select** enters the set at the reps shown. The turn passes.
- **Down** takes one off the reps to enter; **Up** puts one back, up to the reps asked for.
- **Select, held** opens the menu.

### A short set

```text
+-------------------------+
| Squat                   |
+-------------------------+
|#RUTH           set 3/5 #|
|#  60 lb x 4   of 5     #|
|#  7.5/side   rest 3:10 #|
+-------------------------+
| Chloe          set 3/5  |
|   65 lb x 5             |
|   10/side    load next  |
+-------------------------+
| 17:22             HR 131|
+-------------------------+
```

Down was pressed once. **Select** enters 4. Down goes to 0, a set attempted with no rep made. The number is forgotten if the app is left before Select.

### Resting

```text
+-------------------------+
| Squat                   |
+-------------------------+
| Ruth           set 4/5  |
|   60 lb x 5             |
|   7.5/side   4 of 5 last|
+-------------------------+
|#CHLOE          set 3/5 #|
|#  65 lb x 5            #|
|#  10/side    rest 2:10 #|
+-------------------------+
| 17:22             HR 118|
+-------------------------+
```

Resting is a line, not a screen: every button does what it does above. "rest 2:10" counts up from Chloe's own last set. At 3:00 the watch vibrates once, two short pulses, and the line reads "rested 3:00" and keeps counting. Ruth's last set fell short, so when her turn comes her line turns to "rested" at 5:00.

### The menu, and taking a set back

```text
+-------------------------+
| Squat                   |
+-------------------------+
|#Take back              #|
|#  Ruth set 3, 4 reps   #|
| Ruth sits out Squat     |
| Chloe sits out Squat    |
| Finish workout          |
|                         |
+-------------------------+
| 17:22             HR 118|
+-------------------------+
```

- **Up, Down** move; **Select** does the row; **Back** closes the menu.

"Take back" names the latest entry, a set or a sit-out, and removes it: here the turn returns to Ruth's set 3, at 5 reps, ready for Down. Taking back again removes the entry before, into earlier exercises too. This is the only correction on the wrist (question 3). A lifter who sat out comes back the same way, while the sit-out is the latest entry.

### One lifter sitting out

```text
+-------------------------+
| Squat                   |
+-------------------------+
|#RUTH           set 4/5 #|
|#  60 lb x 5            #|
|#  7.5/side   rest 0:50 #|
+-------------------------+
| Chloe                   |
|   sitting out Squat     |
|   2 of 5 sets entered   |
+-------------------------+
| 17:26             HR 124|
+-------------------------+
```

Ruth takes every turn until the exercise is done. A lifter alone has this screen with no second half, and the one half's type larger.

### Finish

```text
+-------------------------+
| Finish workout?         |
+-------------------------+
| Squat                   |
|   Ruth   5 5 4 5 5      |
|   Chloe  5 5 - - -      |
| Bench Press             |
|   Ruth   5 5 5 5 5      |
|   Chloe  5 5 5 5 5      |
| Bent Over Row           |
|   Ruth   5 5 5 5 5      |
|   Chloe  sat out        |
|      Select: finish     |
+-------------------------+
```

Shown when no set is left, and from the menu at any time; a set asked for and not entered is a dash.

- **Select** finishes. Nothing is entered or taken back after it.
- **Up, Down** scroll. **Back** returns to the exercise, where the menu can still take back.

### Waiting to send, then sent

```text
+-------------------------+    +-------------------------+
| Workout finished        |    | Workout finished        |
+-------------------------+    +-------------------------+
| 17:02 to 17:51          |    | 17:02 to 17:51          |
|                         |    |                         |
| Ruth    waiting         |    | Ruth    on the phone    |
| Chloe   waiting         |    | Chloe   on the phone    |
|                         |    |                         |
| Waiting for the phone.  |    | Open WatchLifts'        |
| Kept here until it      |    | settings on the phone   |
| has them.               |    | to save them to your    |
|                         |    | records.                |
+-------------------------+    +-------------------------+
```

No button but Back does anything, except **Select, held** while waiting: "Discard these workouts", asked twice, for a phone that is never coming back.

## Rules

**The turn.** The exercise under way is the first, in the session's order, at which some lifter has a set left. At it, the turn is the lifter with sets left who has entered the fewest, the first lifter on a tie. Everything else follows:

- Two lifters alternate from set 1, the first lifter first.
- A lifter alone takes every turn.
- A lifter with more sets than the other finishes them alone. Deadlift at 1×5 for one and 3×5 for the other goes Ruth, Chloe, Chloe, Chloe.
- At an exercise one lifter's planned workout lacks, the other lifts alone, and the first's half says "not in your workout".
- When nobody has a set left at the exercise, the next one is under way.

**Sitting out.** A lifter who sits out keeps the sets already entered. With none, the exercise is no attempt and its load holds, as in Strength. With some, Strength judges the exercise on them, and fewer sets than asked for is a failure.

**Rest.** A lifter's rest runs from their own last set, at whichever exercise; the other lifter's set is part of it. Rested enough is 3 minutes after a set that reached its reps and 5 minutes after one that fell short. The watch vibrates once, at that moment, if the turn is that lifter's. A turn that arrives with the rest already over gets no vibration: someone has just pressed Select. Nothing vibrates before the first set.

**Leaving the app.** Every entry is persisted as it is made, the changed lifter's workout only. Reopening, or the watch restarting, shows the same turn with the rest still counting. A rest vibration at least 30 seconds ahead (Pebble's floor for a wakeup) is also a wakeup: it reopens the app on the exercise and vibrates. Nearer than that, it comes only if the app is open. Every change to the workouts cancels it and schedules the one now due, if any: a set entered, a sit-out, an entry taken back. Finishing, a time-out or a discard leaves none.

**A session arriving.** The phone sends its session whenever the watchapp starts, so most arrivals are the session already held, and change nothing. Another session:

- replaces the one held when nobody has pressed start, or every finished workout is on the phone;
- while workouts are under way, changes nothing, and the watch asks: "New session from the phone. Keep entering this one?", Select to keep, Select held to discard the workouts and take the new session;
- while finished workouts wait for the phone, changes nothing; the phone sends it again once it has confirmed them.

**Finishing.** Each workout runs from the Start press to the last set entered, whenever Finish is pressed. A lifter with no set entered has no workout: nothing is sent or written for them. Finish with no set entered by anyone goes back to "Session received". Twelve hours after Start, workouts still under way finish themselves the same way, ending at the last set entered: a set is never entered the next day against yesterday's start, and every set's time fits the two bytes it is stored in.

**Until the phone confirms.** The watch keeps the session and both workouts. It sends each unconfirmed workout at Finish and at every start, and marks one confirmed only on the phone's `FinishedWorkoutReceived`. The watch goes on holding the session, as "sent", until another replaces it, so the same session sent again is never mistaken for a new one.

**What the phone does with a workout** (`FinishedWorkout.receive`):

- Its session is one the phone sent: the workout is kept, in place of any earlier copy, and the phone answers once it is in `localStorage`.
- The page has already written it (the answer was lost, and the watch sent it again): the phone answers and keeps nothing. It remembers what was written for as long as it remembers the session.
- The phone has no such session (its storage was cleared): it does not answer. The watch keeps the workout and says "waiting"; "Discard these workouts" is the way out.

The phone forgets a waiting workout only when the page has written it (#1905).

**One unit, one bar.** A session has one load unit and one bar weight. `Session.make` takes every load with its own unit and refuses, by name, a bar and loads not all in one unit, and a load that is not a multiple of 0.5 (61.25 kg): the page says which, and nothing is rounded or converted. Below the bar's weight a load's line reads "less than the bar" in place of a per-side number.

## Questions

Each is open; the text above takes the recommended side so there is something to read.

1. **One list of exercises for the session, or one per lifter?** #1900 says per lifter. Recommended: one list, with what each lifter is asked for at each exercise, because the watch has to know which sets share the bar. The page builds it (`Session.make`: the first lifter's order, then anything only the second has). It costs the case of two lifters doing the same exercises in different orders, which one bar rules out anyway.
2. **Who fixes the finished workout's id?** #1903 says the watch, when the workout starts. Recommended: the page, as the session's id; a workout's id is that and the lifter's index. The watch then needs no random numbers, and one session can only ever be written once, however often it is sent or restarted. It costs redoing a session after it is finished: the page has to send it again as a new one.
3. **Is taking back the latest entry enough correction?** #1901 says a set entered by mistake can be corrected. Recommended: take back only, repeatable. It covers the double press and the wrong count noticed at once. It costs the wrong count noticed three sets later: take those sets back and enter them again, or fix it afterwards in Strength (#1909). The alternative is a grid of every set with a cursor, a second way to enter a set.
4. **Exercises strictly in the session's order?** Two views.
   - The sketch as drawn: yes, for the first version. Nothing but the sets is stored, and the turn is read from them. It costs the day the squat rack is taken: the watch has no way to do the bench first and come back.
   - The lead's view: a "Switch to" row in the menu from the first version. A taken squat rack is ordinary, and without the row the watch is unusable that day. It costs one stored value, the exercise chosen: the turn rule then starts from it and falls back to the session's order when it is done.
5. **Rest: these lengths, this one signal, no switch?** Recommended: 3 and 5 minutes, compiled in; one vibration; no setting to turn it off. The watch can't tell StrongLifts' easy set (90 seconds) from a hard one, so it has no 90-second signal, only the count. It costs a buzz nobody wanted when two lifters trade sets faster than 3 minutes each, which the count already shows. A setting would be a first row in the menu.
6. **A new session while workouts are under way: ask, or just take it?** Recommended: ask on the wrist, as above. Taking it is simpler, and a mis-tap on the phone page then discards half a workout.

Also for a correction if wrong: the watch says "enter" where the tickets say "log" and "record" (the table above says why), and a lifter who entered no set gets no workout written, so the two lifters' records can come apart by a day.

## Not in the first version

- Warm-up sets.
- Which plates make up a side.
- "Failure 2 of 3" on the wrist; Strength can supply the count and the session has no field for it.
- Platforms other than emery; touch.
- Sending or writing without opening the page on the phone.
- Editing a finished workout on the watch.
