# Watch Session Explanation

How a workout is planned on the phone, entered on the wrist and handed back: the model behind the watch track of #1899, in #1900 (the session), #1901 (sets on the wrist), #1902 (rest) and #1903 (the finished workout).

**This is a proposal for what is not built yet: the rest, and handing the finished workouts to the phone.** The session and entering sets on the wrist are built, as the [watchapp's README](../watch-lifts-watchapp/README.md) describes (the screens and their buttons, the turn, taking back, sitting out and finishing, what is persisted, the `Session` message and its caps). Everything below is written as the thing itself so it can be corrected before it is built, and the questions at the end are open. The declarations are at their real paths, marked `SKETCH`; they compile and nothing defines them. Each PR that builds a part deletes that part from here and removes the `SKETCH` marks it fulfils.

| Read                                                                                                                                         | For                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [`rest.h`](../watch-lifts-watchapp/src/c/rest.h)                                                                                             | The rest rule                                                     |
| [`finished-workout-wire.h`](../watch-lifts-watchapp/src/c/finished-workout-wire.h)                                                           | The bytes the watch sends, and the phone's answer                 |
| [`workouts.h`](../watch-lifts-watchapp/src/c/workouts.h), its last block                                                                     | Which finished workouts the phone has confirmed                   |
| [`state.h`](../watch-lifts-watchapp/src/c/state.h), its last block                                                                           | The rest wakeup's persist key, and a session waiting on the phone |
| [`session-sketch.ts`](../watch-lifts-core-js/src/session-sketch.ts), [`finished-workout.ts`](../watch-lifts-core-js/src/finished-workout.ts) | The phone's side, ES5: the sessions sent, the workouts waiting    |
| [`workout-submission.ts`](../watch-lifts-core-js/src/workout-submission.ts)                                                                  | A finished workout as `PlannedWorkout.submit`'s inputs            |

## The model

**The phone sends a session; the watch fills in one workout per lifter; the phone gets each workout back.**

The watch stores only what was entered: for each lifter, at each exercise, the reps of each set and when it was entered. Whose turn it is, which exercise and which set are read from that every time, never stored. That part is built; the rest and the finished workout below read the same sets.

| Name             | What it is                                                                                           | What it is not                            |
| ---------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| rest             | How long since the lifter whose turn it is entered their own last set, against how long it should be | A countdown, or a state the watch is in   |
| finished workout | One lifter's workout once Finish is pressed, on its way to the phone                                 | Written to the record: the page does that |

**Ids stay on the phone.** The page mints an id for each session. The watch names lifters and exercises by their index in the session and sends back the session's id, the lifter's index and the reps by exercise index. The phone reads the exercise ids from the session it kept. The page needs more than exercise ids to write a workout (the Patient, and the `ExerciseRequest` each exercise was performed against), far more than fits a 256-byte message, so the phone remembers the session with them (`Session.OfRecords`, built); the indexes then cost nothing. The ids the page mints for what it writes use the same indexes, so they stay short whatever an exercise is called.

**The phone keeps every session it has sent** (`Session.Sent`), by id, not only the latest, which is all it keeps today (`PhoneSettings.Kept`). The page saving a second session while the first is still on the watch loses nothing: the first's workouts find their session when they arrive. A session is forgotten when a workout of a later one arrives, since the watch holds one session at a time and has moved on. Each workout then waits with its own copy of its session until the page has written it. The watch knows a session by its id alone, and a session that arrives under the id of the one held changes nothing on it. So whatever the phone sends under one id must stay the same session: a changed one needs a new id, or the workouts come back entered against loads and sets the phone no longer has under that id.

**Messages.** The manifest's `messageKeys` gain these two beside `Session`.

| Key                       | Direction     | Bytes | When                                                                              |
| ------------------------- | ------------- | ----- | --------------------------------------------------------------------------------- |
| `FinishedWorkout`         | watch → phone | 72    | Once per lifter on Finish, one at a time, and again at every start until answered |
| `FinishedWorkoutReceived` | phone → watch | 9     | Once the workout is in the phone's `localStorage`, or was already written         |

## On the wrist

The screen is 200 × 228. The screens sets are entered on are built, and the two parts below change them.

### Resting

```text
+-------------------------+
| Squat                   |
+-------------------------+
| Ruth           set 4/5  |
|   60 lb x 5             |
|7.5/side last set 1 short|
+-------------------------+
|#CHLOE          set 3/5 #|
|#  65 lb x 5            #|
|#  10/side    rest 2:10 #|
+-------------------------+
| 17:22             HR 118|
+-------------------------+
```

Resting is a line, not a screen: every button does what it does without it. The line is the right of the bottom line in the half of the lifter whose turn it is, which is empty until this is built. "rest 2:10" counts up from Chloe's own last set. At 3:00 the watch vibrates once, two short pulses, and the line reads "rested 3:00" and keeps counting. Ruth's last set fell short, as the other half's "last set 1 short" already says, so when her turn comes her line turns to "rested" at 5:00.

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

These replace the built "Workout finished" screen, which shows the times and each lifter's sets entered, says the workouts are kept on the watch, and lets Select held replace them with a session that is waiting. No button but Back does anything, except **Select, held** while waiting: "Discard these workouts", asked twice, for a phone that is never coming back.

## Rules

**Rest.** A lifter's rest runs from their own last set, at whichever exercise; the other lifter's set is part of it. Rested enough is 3 minutes after a set that reached its reps and 5 minutes after one that fell short. The watch vibrates once, at that moment, if the turn is that lifter's. A turn that arrives with the rest already over gets no vibration: someone has just pressed Select. Nothing vibrates before the first set.

**Leaving the app.** Reopening, or the watch restarting, shows the same turn, as built, with the rest still counting. A rest vibration at least 30 seconds ahead (Pebble's floor for a wakeup) is also a wakeup: it reopens the app on the exercise and vibrates. Nearer than that, it comes only if the app is open. Every change to the workouts cancels it and schedules the one now due, if any: a set entered, a sit-out, an entry taken back. Finishing, a time-out or a discard leaves none.

**A session arriving.** As built, once workouts are started another session never replaces them without a press: under way the watch asks, and finished they stay until Select held on the finished screen takes the waiting session. The phone having the finished workouts changes that:

- another session replaces the one held when nobody has pressed start, or every finished workout is on the phone;
- while finished workouts wait for the phone, it changes nothing and no press replaces them but "Discard these workouts"; the phone sends it again once it has confirmed them.

**Finishing.** A lifter with no set entered has no workout: nothing is sent or written for them.

**Until the phone confirms.** The watch keeps the session and both workouts. It sends each unconfirmed workout at Finish and at every start, and marks one confirmed only on the phone's `FinishedWorkoutReceived`. The watch goes on holding the session, as "sent", until another replaces it, so the same session sent again is never mistaken for a new one.

**What the phone does with a workout** (`FinishedWorkout.receive`):

- Its session is one the phone sent: the workout is kept, in place of any earlier copy, and the phone answers once it is in `localStorage`.
- The page has already written it (the answer was lost, and the watch sent it again): the phone answers and keeps nothing. It remembers what was written for as long as it remembers the session.
- The phone has no such session (its storage was cleared): it does not answer. The watch keeps the workout and says "waiting"; "Discard these workouts" is the way out.

The phone forgets a waiting workout only when the page has written it (#1905).

## Questions

Each is open; the text above takes the recommended side so there is something to read.

1. **Who fixes the finished workout's id?** #1903 says the watch, when the workout starts. Recommended: the page, as the session's id; a workout's id is that and the lifter's index. The watch then needs no random numbers, and one session can only ever be written once, however often it is sent or restarted. It costs redoing a session after it is finished: the page has to send it again as a new one.
2. **Rest: these lengths, this one signal, no switch?** Recommended: 3 and 5 minutes, compiled in; one vibration; no setting to turn it off. The watch can't tell StrongLifts' easy set (90 seconds) from a hard one, so it has no 90-second signal, only the count. It costs a buzz nobody wanted when two lifters trade sets faster than 3 minutes each, which the count already shows. A setting would be a first row in the menu.

Also for a correction if wrong: a lifter who entered no set gets no workout written, so the two lifters' records can come apart by a day.

## Not in the first version

- Warm-up sets.
- Which plates make up a side.
- "Failure 2 of 3" on the wrist; Strength can supply the count and the session has no field for it.
- Platforms other than emery; touch.
- Sending or writing without opening the page on the phone.
- Editing a finished workout on the watch.
