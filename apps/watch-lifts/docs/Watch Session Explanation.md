# Watch Session Explanation

How a workout is planned on the phone, entered on the wrist and handed back: the model behind the watch track of #1899.

**This is a proposal for what is not built yet: writing the finished workouts to the lifters' records (#1905).** The session, read from the records by a signed-in page or typed into its table, entering sets on the wrist, the rest, and the finished workouts sent to the phone and kept there are built, as the [watchapp's README](../watch-lifts-watchapp/README.md) and the [page's](../watch-lifts-web/AGENTS.md) describe. The declarations below are at their real path, marked `SKETCH`; they compile and nothing defines them. The PR that builds them deletes this document's proposal and removes the `SKETCH` mark.

| Read                                                                        | For                                                            |
| --------------------------------------------------------------------------- | -------------------------------------------------------------- |
| [`workout-submission.ts`](../watch-lifts-core-js/src/workout-submission.ts) | A waiting finished workout as `PlannedWorkout.submit`'s inputs |

## The model

**The phone sends a session; the watch fills in one workout per lifter; the phone gets each workout back and keeps it until the page has written it.**

**Ids stay on the phone.** The page mints an id for each session. The watch names lifters and exercises by their index in the session and sends back the session's id, the lifter's index and the reps by exercise index. The phone reads the exercise ids from the session it kept. The page needs more than exercise ids to write a workout (the Patient, and the `ExerciseRequest` each exercise was performed against), far more than fits a 256-byte message, so the phone remembers the session with them (`Session.OfRecords`); the indexes then cost nothing. The ids the page mints for what it writes use the same indexes, so they stay short whatever an exercise is called.

**A workout is written once.** A finished workout's id is its session's id and the lifter's index, so every write of it lands on the same resources, however often the watch sends it. The phone forgets a waiting workout only when the page has written it (`FinishedWorkout.markWritten`), and remembers that it was written for as long as it remembers the session, so a late resend is answered and not kept again.

**A lifter with no set entered has no workout:** nothing is sent or written for them, so two lifters' records can come apart by a day.

## Not in the first version

- Warm-up sets.
- Which plates make up a side.
- "Failure 2 of 3" on the wrist; Strength can supply the count and the session has no field for it.
- Platforms other than emery; touch.
- Sending or writing without opening the page on the phone.
- Editing a finished workout on the watch.
