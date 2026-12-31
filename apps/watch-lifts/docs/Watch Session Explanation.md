# Watch Session Explanation

How a workout is planned on the phone, entered on the wrist and handed back: the model behind the watch track of #1899.

The [watchapp's README](../watch-lifts-watchapp/README.md) and the [page's AGENTS.md](../watch-lifts-web/AGENTS.md) describe each end; this is what they share.

## The model

**The phone sends a session; the watch fills in one workout per lifter; the phone gets each workout back and keeps it until the page has written it.**

**Ids stay on the phone.** The page mints an id for each session. The watch names lifters and exercises by their index in the session and sends back the session's id, the lifter's index and the reps by exercise index. The phone reads the exercise ids from the session it kept. The page needs more than exercise ids to write a workout (the Patient, and the `ExerciseRequest` each exercise was performed against), far more than fits a 256-byte message, so the phone remembers the session with them (`Session.OfRecords`); the indexes then cost nothing. A finished workout has each exercise's reps under its index, whatever order the exercises were done in. The ids the page mints for what it writes use the same indexes, so they stay short whatever an exercise is called.

**A workout is written once.** A finished workout's id is its session's id and the lifter's index, so every write of it lands on the same resources, however often the watch sends it. The page looks for the workout's `Procedure` on the server before writing, so closing the page, a lost answer or a second visit never writes it again, nor puts back one the lifter has since removed in Strength. The phone forgets a waiting workout only when the page says it is on the record, or the user removed it there (`FinishedWorkout.markWritten`), and remembers that it was written for as long as it remembers the session, so a late resend is answered and not kept again.

**A workout is checked on the phone before it is written.** The page opens each workout the record still plans with its sets as the watch sent them, and writes it only when its lifter saves it. Before that, each set's reps can be changed, from 0 to 99 as on the watch, and a set marked not clean, which Strength counts as a failed set. Nothing else changes: no set is added or taken away, and each keeps its time, so the heart rate is cut as it would be without the change (`WorkoutSubmission.changeSet`). The changes live in the open page: one closed before saving opens again as the watch sent it. No next session is offered while a workout is unsaved, since the workout due follows from it, unless the lifter removes it from the phone: until the hand-back that can be undone, and a removed workout holds nothing back.

**A workout is written only if the record still plans it.** The lifter's next workout must ask for exactly the `ExerciseRequest`s this one was performed against, with no workout on the record since (`WorkoutSubmission.submit`). Anything else would decide the next loads from the wrong history, so it stays on the phone with its reps shown, to be entered in Strength by hand. A page opened by a crafted link would have to name the ids of the lifter's active requests to have anything written.

**A lifter with no set entered has no workout:** nothing is sent or written for them, so two lifters' records can come apart by a day.

**A workout cancelled on the watch never leaves it.** "Cancel workout", above the plan once the lifters have begun or under "Finish with sets left?", drops every entry and the heart rate and leaves the session not started, so nothing is sent, kept on the phone or written. Finishing keeps the workouts: "Finish and save".

**The reps are what was performed, not what was asked for.** A lifter can do more reps than planned, and the set goes to the record as done. The watch has no word for a set made but not clean: the page's check is where one is marked. The number of sets is the plan's: no more than asked for are taken.

**A set has a start and an end on the watch.** Its lifter starts it and ends it with the reps, so the watch knows how long each set took and how long its lifter had rested, and asks who has the watch on, so it knows whose sets it was worn for. Neither is guessed: how long a set entered after the fact took is not known, nor one the watch's clock was set back around. The finished workout the phone gets carries, beside each set's reps, when it was entered and how long it took or that this isn't known. A set's start is worked out from the two, and a rest from two sets; neither is sent.

**A warm-up is a lifter's own time, like a set.** At an exercise, before their first set there, each lifter can warm up: they start it and end it on the watch as they do a set, and nothing in it is counted, no reps and no load. Their rest then runs from its end, and never reads as long enough. The finished workout carries, beside the sets, when each lifter's timed warm-up ended and how long it took, and the page writes the wearer's heart rate over it: an `Observation` of its own, the warm-up's only trace on the record. A warm-up no set of its lift follows is not written.

**A set goes on the record over its own span, when that is known.** One whose time isn't known goes over the whole workout, as every set Strength's own form writes does: it was done somewhere within it, and the record claims no more. So does one whose times put it outside its workout (`WorkoutSubmission.fromWaiting`), which only sets an earlier build kept, with the watch's clock set back, can have. Changing a set's reps on the watch leaves its time, and taking a set back leaves the times of the others. The sets of an exercise are still read in the order done: see `ExerciseSetObservation.performedIn` in [apps/strength](../../strength/AGENTS.md).

**The heart rate is the wearer's.** It comes with a finished workout as one trace from the workout's start, a sample every few seconds, and only in the workout of the lifter who had the watch on: where the other had it, there is no reading. The watch says nothing of which set a sample was in. The record has it cut by the times of the sets and warm-ups, one `Observation` for each set, each rest between two and each warm-up (`WorkoutHeartRate` in [apps/strength](../../strength/AGENTS.md)), so a set whose time isn't known has none, and nor do the rests beside it. The rest from the lift before ends where a warm-up starts, and the rest from its end to the first set is one of its own.

**The watch works out the weight a side.** The session already carries the unit, the bar and each load, so the weight that goes on each side, half of what the load is over the bar, needs no more of the message. Strength works it out too (`strength-core`'s `BarLoading`), and a test compares the two at every load a session can carry. Neither works out plates: the lifter knows which they have.

## Not in the first version

- Warm-up sets.
- "Failure 2 of 3" on the wrist; Strength can supply the count and the session has no field for it.
- Platforms other than emery; touch.
- Sending or writing without opening the page on the phone.
- Editing a finished workout on the watch.
