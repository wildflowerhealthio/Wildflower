# AGENTS.md — apps/strength

**Strength**, a SMART-on-FHIR strength-training app: the app itself is
[`strength-web`](./strength-web/AGENTS.md), published at
<https://strength.wildflowerhealth.io/>, and the packages beside it are the
pure core and the screens it composes.

**Strength-training plans**: a person's lifting program as the FHIR R4
resources that store it — a `PlanDefinition` of days that cycle in order,
the `ServiceRequest` the lifter works at for each exercise, a `Procedure` for
each workout (one day of it) they perform and an `Observation` for each set
in it — and the
decision after each workout whether a lift's load goes up, holds, or deloads.
FHIR's workflow chain of definition, order and event — `PlanDefinition` →
`ServiceRequest` → `Procedure` and `Observation` — with StrongLifts 5×5 as a
template rather than a special case.

## Packages

- `strength-core` — the pure lifting layer. Its root export is one namespace per concept, each mirroring a `fhir-r4`
  namespace: a `Schema` that decodes the decoded `fhir-r4` type into a `Type`
  narrowing it, a `make` that builds one from the domain inputs (returning the
  `Type` or a `ParseError`), and getters for the domain values it holds.
  - `Load` — a `Quantity` narrowed to a finite, non-negative `value` in UCUM
    `[lb_av]` or `kg` with no comparator. Its unit is that UCUM code
    everywhere: `make({ value, unit })` takes it, `unitOf` reads it back, and
    `withValue` keeps it.
  - `ExerciseConcept` — a `CodeableConcept` narrowed to exactly one coding in
    `WildflowerCodeSystem.Exercise`, its `code` a slug exercise id and its
    `display` the name (`idOf`, `nameOf`, and `idFromName`, the one slug rule).
  - `TrainingPlanDefinition` — a `PlanDefinition` narrowed to an `id`, a
    canonical `url`, a non-empty, trimmed `title` and a non-empty `action` of
    days in cycle order; `exerciseOf`, `exercisesOf`, `daysOf`, `nextDay`
    (what the "today" screen shows, from the latest completed workout) and
    `isSameProgram` (two of them alike in title, days and how each exercise
    is run, whatever their `id` and `url`) and `isSameStoredProgram` (the
    same program under the same `id`: what an editor checks its seed
    against). Its
    parts are sub-namespaces, so a consumer writes
    `TrainingPlanDefinition.Day.Type`:
    - `TrainingPlanDefinition.Day` — a `PlanDefinition.action` narrowed to a
      non-empty, trimmed `title` (the label) and a non-empty nested `action`
      of exercises (definitions), in order (`labelOf`, `exercisesOf`).
    - `TrainingPlanDefinition.Exercise` — a nested `PlanDefinition.action`
      narrowed to one `ExerciseConcept`, one `sets` and one `reps` exercise
      parameter concept among its `code`s, and one progression rule among its
      extensions (`exerciseConceptOf`, `exerciseIdOf`, `setsOf`, `repsOf`,
      `progressionRuleOf`).
    - `TrainingPlanDefinition.ProgressionRule` — a `LiftingProgression`
      extension narrowed to one sub-extension per `Part` (`unit`,
      `increment`, `failuresBeforeDeload`, `deloadFraction`, `minimumLoad`,
      `loadStep`), each in range, with a getter per part and
      `movableLoadSchema` / `startingLoadSchema`, the loads a rule moves and
      the loads a lifter may start at.

    Inside these modules the types, schemas and variables carry their full
    names (`TrainingPlanDefinitionDaySchema`, `trainingPlanDefinitionDay`);
    the exports are short (`Schema`, `Type`, `make`, `labelOf`) because the
    namespace says the rest.

  - `ExerciseRequest` — a `ServiceRequest` whose service is an exercise,
    narrowed to an `id`, an `ExerciseConcept` `code`, exactly one
    `instantiatesCanonical` (the training plan definition url) and exactly
    one `load`, `sets` and `reps` `orderDetail`: sets × reps at one `Load`.
    `make` refuses an exercise the training plan definition does not run
    (`ExerciseNotInTrainingPlanDefinition`), a load in another
    unit than the exercise's rule, or one under its floor. `progress` is the
    increment / hold / deload step: it returns the `Decision`, the current
    `ExerciseRequest` closed as it says, and the next one issued in its place
    (`None` on a hold). `changeLoad` is the lifter's own change of one load:
    it checks the new load as a starting load is checked (the rule's unit, at
    or above its floor, any multiple of the load step or none) and returns
    the current `ExerciseRequest` closed (`revoked`) and the next one issued
    in its place. `makeForEachExercise` starts a training plan
    definition — one `ExerciseRequest` per exercise it runs, from a starting
    `Load` per exercise id (`StrongLifts5x5.STARTING_LOADS` is the
    template's), refusing exercises with none, naming every one
    (`ExerciseWithoutStartingLoad`) — and `changeTrainingPlanDefinition`
    keeps each active one that already asks for the work the start would,
    revokes the others and starts one per exercise left without. `attemptsAt`, `isMetBy`,
    `isShortSet` (the fact: one of the sets asked for, with fewer reps than
    asked) and `isFailedSet` (the decision: one of the sets asked for that
    fell short or was not clean, which is what `isMetBy` judges by),
    `consecutiveFailures` ("failure 2 of 3"), `canDeload` (whether a
    deload would lower the load, not at the rule's floor), `close` and
    `forExercise` complete it; `reopen` makes a closed one `active` again and
    `withdraw` marks one issued by mistake `entered-in-error`
    (`WITHDRAWN_STATUS`).
  - `WorkoutProcedure` — a `Procedure` performing one day of a training plan
    definition, narrowed to an `id`, a status of `in-progress` or
    `completed`, the day's label as its `code` (in
    `WildflowerCodeSystem.TrainingPlanDefinitionDay`), the training plan
    definition url as its one `instantiatesCanonical`, a `performedPeriod` with a start (and an end
    exactly once completed), and at least one `basedOn` `ServiceRequest` — the
    `ExerciseRequest`s it carries out. `make` starts one from
    `{ trainingPlanDefinition, trainingPlanDefinitionDay, … }`, refusing a day
    the training plan definition does not cycle through
    (`DayNotInTrainingPlanDefinition`) or `ExerciseRequest`s of another
    training plan definition, naming every one
    (`ExerciseRequestNotOfTrainingPlanDefinition`); `complete` ends it;
    `dayLabelOf` and `trainingPlanDefinitionUrlOf` read it; `latestCompleted`
    and `completedByStart` order them; `withdraw` takes one off the record
    (`entered-in-error`, `WITHDRAWN_STATUS`), which is then no workout.
  - `ExerciseSetObservation` — an `Observation` narrowed to an `id`, a status
    other than a retracted one, an `ExerciseConcept` `code`, an
    `effectivePeriod` with a start and an end at or after it, a non-negative
    `valueInteger` (the reps), exactly one `basedOn` `ServiceRequest`,
    exactly one `partOf` `Procedure` and at most one `component` saying
    whether its form was clean. `make` takes the `ExerciseRequest` the
    set was performed against, the `WorkoutProcedure` it was part of, its
    span, when known, and whether it was clean; `spanIn` reads that span back,
    `None` when it isn't known; `isClean` reads whether it was clean, which a
    set that says nothing of its form was, and `notCleanSetNumbersOf` numbers
    from 1 those that were not among one exercise's sets in order;
    `performedIn` picks out the sets of one exercise in one workout, in the
    order done; `correct` puts a set's
    reps, its span and whether it was clean right (`corrected`)
    and `withdraw` takes it off the record (`entered-in-error`). The reps are
    those performed, clean or not: a set made in full but not clean keeps its
    reps and fails all the same (`ExerciseRequest.isFailedSet`).
  - `HeartRateObservation` — an `Observation` of LOINC's heart rate, `8867-4`,
    over one set of a workout, one rest between two or one warm-up before a
    lift: a `SampledData` in `valueSampledData`, `partOf` the workout's
    `Procedure`. It names no set, since a set's id is its place and a
    correction moves the sets after it; its `effectivePeriod` says which set,
    rest or warm-up it was. `traceOf` reads the readings back, `isOfHeartRate`
    tells one from a set, `isOverRest` and `isOverWarmUp` tell its kind
    by its component, and `isOfExercise` which exercise that names.
  - `HeartRateTrace` and `WorkoutHeartRate` — a lifter's heart rate over a
    whole workout as a watch measures it, and what cuts it into a
    `HeartRateObservation` for each set and each rest `PerformedWorkout`
    knows, and for each warm-up it is handed (`WarmUpSpansByServiceRequestId`); `forEachTimedSet`
    finds each set's own again, and that of the rest after it, a rest after
    the set's own lift. A warm-up is
    stored only as the heart rate over it, and only when its lift's first set
    is timed and no timed set lies from its start to that set, so it can lie
    in no rest but the one before that set: the rest from the lift before ends
    where it starts, and the rest from its end to the lift's first set is
    `rest-after` that lift, its `note` saying it follows the warm-up. So the recovery after a lift's last set
    ends where the next lift's warm-up starts. Nothing is stored for a set
    that isn't timed, a rest that isn't known, or where there is no reading.
    `PlannedWorkout.submit` takes one as `heartRate`, and the warm-ups as
    `warmUpSpansByExerciseId`.
  - `PlannedWorkout` — the workout due next, derived and never stored: `make`
    takes a training plan definition, the lifter's `ExerciseRequest`s and
    their workouts and sets, and returns the `nextDay`, the latest completed
    workout it follows (`None` before the first) and, per exercise of
    it (once each, in order), its exercise (definition), its one active
    `ExerciseRequest` and the attempts at it (`consecutiveFailuresOf`,
    `failuresBeforeDeloadOf` — "failure N of M" — and `deloadStandingOf`:
    `counting` below M, `due` once N is at or past M (as after an edit lowered
    M), or `heldAtFloor` there with the load at its rule's floor), refusing
    exercises with no
    active `ExerciseRequest` or several, naming every one
    (`ExerciseNotRequestedOnce`). `submit` turns it and the sets performed
    (`SetsByExerciseId`: each set's reps, whether it was clean, and its span
    when known) into
    everything to write: the completed `WorkoutProcedure`, an
    `ExerciseSetObservation` per set, the `HeartRateObservation`s of a heart
    rate it is handed, and each `ExerciseRequest.Progress`.
  - `SubmittedWorkout` — the latest completed workout read back from the
    record with everything submitting it wrote, derived and never stored:
    `latest` takes a training plan definition, the lifter's
    `ExerciseRequest`s in every live status and their workouts and sets, and
    returns the workout's `WorkoutProcedure`, its day and, per
    `ExerciseRequest` it carried out, the sets entered, the earlier attempts
    and every `ExerciseRequest` that `replaces` it (`decisionOf`,
    `plannedWorkoutBefore` — the workout as it was planned); or, when the
    latest workout is there and no longer matches what it is read against,
    `LatestWorkoutNotReadWhole`, saying how (its day or one of its exercises
    is no longer in the program, or a request it carried out was not read). `remove` takes
    it off the record: the `Procedure` and every set withdrawn, each request
    it closed reopened, each one it issued withdrawn. `correct` puts its sets
    right, each one's reps, its period and whether it was clean, from a
    `PlannedWorkout.SetsByExerciseId` (`performedSetsByExerciseIdOf` is the
    recorded sets as one): `remove` then `PlannedWorkout.submit` under the
    workout's own ids, folded into one final state per resource id. Both refuse once another
    workout has started after it (`WorkoutStartedSinceSubmitted`) or a
    request it closed or issued has changed since, naming every exercise
    (`ExerciseChangedSinceSubmitted`). `removedResourcesOf` and
    `correctedResourcesOf` list what each writes.
  - `PerformedWorkout` — one completed workout as it was performed, derived
    and never stored: `forEachCompleted` takes the lifter's workouts, sets and
    `ExerciseRequest`s and returns, per workout earliest first, its lifts in
    the order it lists them. Each has its `ExerciseRequest` and outcome (`met`,
    `failed` or `skipped`; both `None` when the request is not passed) and its
    sets in the order done: whether each fell short
    (`ExerciseRequest.isShortSet`; a set past those asked for never does),
    whether it was clean (`isClean`)
    and, when it is timed, how long it took (`tookOf`) and its `TimeBefore`:
    `RestInLift`, `RestAfterLift` at a lift's first set, naming the lift
    before, or `SinceTimedSet` when the sets since the lift's last timed one
    are not timed. There is no `TimeBefore` where the record doesn't say, or
    where two sets overlap or another set lies between (two lifts done in
    turns). `lengthIfTimed` is how long the workout took, when any set in it is
    timed.
  - `LiftProgress` — a lift's progress, derived and never stored:
    `forEachLift` takes the lifter's workouts, sets and `ExerciseRequest`s
    and returns, per lift in the order first attempted, every attempt at it
    (`ExerciseRequest.attemptsAt`, one per completed workout with sets of the
    lift, in start order; two when the workout carried out two requests of
    the lift, as another app may write one) beside the `ExerciseRequest` it was judged against
    (a `JudgedAttempt`: `loadOf`, `isMet`, `setRepsOf`, `notCleanSetNumbersOf`
    (the sets not clean, numbered from 1) and `attemptIdOf`,
    unique among a lift's). `workoutProceduresLeftOut` is the workouts with a
    set whose `ExerciseRequest` is not passed, so has no load. `unitRunsOf` splits
    a lift's attempts into runs of one unit, a new run at every change of
    unit (kg, lb, kg is three runs), and `peakOf` is a run's earliest
    attempt at its heaviest load.
  - `StrongLifts5x5` — the template: `trainingPlanDefinition(planDefinitionId)`,
    `EXERCISES` and `STARTING_LOADS`.
  - `BarLoading` — the weight for each side of a bar to reach a `Load`,
    derived and never stored: `make` takes the bar and the load (the total,
    bar included) and returns `LoadBelowBar`, `BarOnly`, or `WeightPerSide`
    — half of what the load is over the bar, in exact decimals — refusing a
    load in another unit than the bar. No plates are worked out: the lifter
    knows which they have. `COMMON_BAR` is the 45 lb and 20 kg bars.
  - `WarmUpSet` — a warm-up set's load and reps, shown and never stored:
    `before` takes the work `Load`, the bar and the load step and returns
    the sets, lightest first — two sets of five on the empty bar, then 5, 3
    and 2 reps at 40%, 60% and 80% of the way to the work load, rounded down
    to the step, dropping any that round onto the bar or the set before, and
    none when none is left — refusing a bar in another unit. Warm-ups are
    never written as `ExerciseSetObservation`s, which an attempt is judged
    on.
  - `BarbellLift` — the two above for an exercise of a planned workout, on the
    common bar of its load's unit. `barLoadingOf` is `None` for an exercise
    that is not a barbell lift: neither one of the lifts it knows by exercise
    id nor under a rule whose `minimumLoad` is at least the bar.
    `warmUpSetsOf` gives each set its `BarLoading` too, in steps of 5 lb or
    2.5 kg, a pair of the lightest plates a gym commonly has, and only for
    the lifts it knows to warm up from the empty bar: not the deadlift or the
    barbell row, which start from the floor, nor an exercise a lifter named,
    whose start nothing on the record says.
  - `ExerciseParameter` (`Code`, the exercise parameter codes) and
    `StrengthFeature` (the `strength-training` feature `CODE`, its `concept`,
    and the `TOKEN` that searches for lifting resources).

  No DOM, no platform imports, no clock of its own. Its arbitraries and
  test helpers, each built through the `make`s, are the
  `strength-core/test-helpers` subpath, for its consumers' tests too.

- `strength-react` — the screens, over `strength-core`'s types as plain props
  and callbacks:
  - `PlannedWorkoutView` — the `PlannedWorkout` due: its day, and per
    exercise the load (its largest text), sets × reps and "failure N of M"
    (or, by `PlannedWorkout.deloadStandingOf`, that the next failed workout
    deloads, or that a lift at its lowest load holds), with a button per set:
    one tap on a set not done enters the reps asked for, and a tap on a done
    set opens a row of its rep counts (0 to the reps asked for, or to the
    reps entered when they are more), "More" to add the next five counts, up
    to 99, "Not clean" and "Not done", so a set is put right in two taps and
    one done for more reps than asked is entered as it was; one set's row is
    open at a time. "Not clean" is a toggle (`aria-pressed`) for a set made
    but not with clean form, which fails the lift as a short set does: the
    set's button then wears a "!" badge in the warning tint (a short set's
    tint is red) and its label ends ", not clean". Pressing it leaves the
    row open, the toggle shown pressed, so the reps can still change. The
    mark stays while the set's reps change; "Not done" clears it, and a set
    entered again is clean (`enteredSetWithReps` in `entered-sets.ts`, which
    both forms call). Sets are numbered as written: the record knows no set
    left not done, so after a gap, the set marked on the form's third button
    is the record's second. Under the load is the weight for each side of the bar, in the words
    WatchLifts' watch has for it ("45 a side", "1.25 a side", "empty bar",
    "less than the bar"), and "Warm-up", closed until opened, lists the
    warm-up sets with their loads, reps and weight a side (`BarbellLift`):
    read, never entered, counted or handed back. The next
    set to do — the first not done of the first exercise with one — has a
    heavier ring and is `aria-current="step"`. "Change
    weight" on an exercise opens an editor of its load in place, checked by
    its rule's `startingLoadSchema` with the refusal said in the lifter's
    words above "Save" and "Cancel"; a saved load is handed back with its
    exercise, for `ExerciseRequest.changeLoad`. Sets are entered against the
    `ExerciseRequest` shown, so a changed exercise starts with none while the
    others keep theirs; a planned workout is the same one across the change
    (`plannedWorkoutKeyOf`: plan url, day, latest completed workout). "Submit
    workout" asks first when sets are not entered, saying how many, and
    hands back a `WorkoutSubmission` — the sets entered by exercise id, each
    its reps and whether it was clean and none timed, and the workout's span,
    read from the `now` it is passed — for `PlannedWorkout.submit`, which
    takes those sets as they are, beside the lifter and `mintId`.
    `setsFixed` disables the set buttons alone, and shows no reps row, for
    the retry of a write that got no answer and may already be saved. Its caller holds
    what is entered (a `WorkoutEntry`): it hands each set entered, chosen or
    marked to `onEntryChange`, its sets (`EnteredSets`: per set `None` while
    not done, else its reps and whether it was clean) keyed by
    `ExerciseRequest` id, and shows the
    `entry` it is passed,
    only the sets of requests the workout works at. The workout's start is the
    first set entered; a change that leaves no set entered clears it.
  - `SubmittedWorkoutView` — what `PlannedWorkout.submit` returned: per
    exercise its decision, old → new load and the reps entered, then the
    sets not clean in words ("45 lb · 5/5/5/5/5 · set 4 not clean").
  - `StartTrainingPlanDefinitionView` — choose among training plan
    definitions and enter a starting load per exercise, each checked by its
    rule's `startingLoadSchema`; hands back the training plan definition and
    its `ExerciseRequest.StartingLoads` for `makeForEachExercise` or
    `changeTrainingPlanDefinition`. It starts the editor's training plan
    definitions too, with the lifter's current loads suggested. `startFixed`
    disables the choice and the loads alone, for the retry of a failed write;
    `programUnsaved` says above the start action that an edit is saved only
    when the program starts.
  - `TrainingPlanDefinitionEditor` — a draft of title, days and exercise
    rows (name, sets, reps, unit and rule), made level by level through each
    `make`, every refusal shown under the field its issue path names, with a
    `role="alert"` count and focus moved to the first; hands back the made `TrainingPlanDefinition.Type`,
    under `current`'s id for an edit and `newPlanDefinitionId` for one
    created. It is seeded from `current` and keeps checking it: when
    `current` is no longer the stored program it was seeded from, an
    unedited form seeds itself again, and an edited one refuses to save and
    offers to load the changed program.
  - `WorkoutHistoryView` — the completed workouts, newest first, one group
    per workout (`PerformedWorkout`): its day and date, and per exercise the
    load, reps per set, those that fell short in red and those not clean
    dotted under, and met / failed / skipped; a line under the reps says
    which sets were not clean ("set 3 not clean"). A workout with no timed
    set shows only that, and nothing to open.
    One with a timed set says how long it took, and its heading is a button
    that opens it. A lift with two timed sets or more is drawn (`TimeStrip`,
    placed by `timeStripLayoutOf`): a block per set on a line of time, 12px a
    minute in every workout, a rest over 6:00 drawn as 6:00 with its length in
    the gap, a set not timed a pale dot, the reps of a set not clean dotted
    under as in the summary, and a lift too long for its row drawn together
    to fit. Beside it, closed, is the rest before the first set that
    fell short ("1:35 before the 4"). Opened, the drawing stays and a table
    under it says how long each set took and the rest before it, and "not
    clean" beside the reps of a set that was not; a lift that is
    not drawn says what is known in a line ("Took 34 s, 5:10 after Overhead
    Press."). Under a lift's times, where a watch measured it, is its heart rate
    (`LiftHeartRate`): each set's ramp up drawn over the others', and its recovery
    beside it on the same scale, up to the next set or to a warm-up before the
    next lift (a warm-up is drawn nowhere), coloured red to purple from set 1 (a seventh
    set red again) and named in a legend, with
    [`plots-figures-react`](../../slices/plots/plots-figures-react/AGENTS.md)'
    `RelativeTimeChart`, and per set the highest it got to and how far it came
    down before the next. Rests are to five seconds (`duration-format.ts`), and a screen
    reader is told them in words. Handed a
    `LatestWorkoutChange` — the latest workout as `changeable`, or as
    `unchangeable` with the sentence that says why — it offers "Correct" and
    "Remove" under that workout and no other; "Remove" tells the caller (`startRemoval`, the
    moment to read the record afresh) and asks first, saying each load that
    goes back and the day due again, and when the workout can no longer be
    changed the sentence it is handed says why in place of the two.
  - `WorkoutCorrectionView` — the latest workout's sets opened on the reps
    recorded, each recorded not clean marked so, entered with
    `PlannedWorkoutView`'s set buttons and reps row ("Not clean" included),
    at the loads and "failure N of M" from before the workout
    (`SubmittedWorkout.plannedWorkoutBefore`); under them what each decision
    becomes ("was Increase" beside one that changes), from the `correct` it
    is passed, run on every change, with "was → 50 lb" beside a lift whose
    next load alone changes (its rule was edited); a set marked or unmarked
    "Not clean" alone is a change to save, and "Not done" clears its mark as
    on Today. "Save" hands back the
    sets entered, each its reps, its span and whether it was clean as the
    record has it, and the recorded sets they were
    entered over, for the caller to make the correction from the record as it then reads. A
    refusal from `correct` is shown by its message where the decisions would
    be. Handed the same workout again as a later read
    found it, with other sets than it opened on, it says above its actions
    that they were changed elsewhere, shows the recorded sets at each lift
    not touched and keeps what was entered at the rest. `setsFixed` disables
    the set buttons alone, for the retry of a write that got no answer and
    may already be saved; `pending` disables every control, and `saving`
    words "Save" as under way.
  - `LiftProgressView` — each lift the completed workouts attempted
    (`LiftProgress.forEachLift`), as a row of its latest load, the change
    across its latest run of one unit (`"+90 lb since Sep 21"`, or
    `"since moving to kg on …"` when it was logged in another unit before)
    and a plain line of load. Dates carry their year unless they fall in the
    current one, read from the `now` it is passed. A row opens to a chart per
    run of one unit, in time order (x the workout date, y the load from 0,
    met attempts dots and failed ones rings, the latest load
    labelled, and the first and the peak when their labels have room), and a table of
    every attempt, newest first: date, load, reps per set with the sets not
    clean named under them ("set 4 not clean"), met / failed. No
    load is converted. How many workouts are left out of a lift's progress
    for want of its `ExerciseRequest` is said above the rows. Charts are inline SVG.

  Writing screens take `pending` (controls disabled) and `error` (an
  `ErrorBanner`; `PlannedWorkoutView`, which makes two writes, takes
  `submitError` and `loadChangeError`). Nothing here fetches, mints an id or
  reads a clock it was not passed.

  Each screen is a folder of `src/` — `planned-workout/`,
  `submitted-workout/`, `start-training-plan-definition/`,
  `training-plan-definition-editor/`, `workout-history/`,
  `workout-correction/` and `lift-progress/` — holding its
  components, one per file named after it in kebab-case, each with its own
  CSS module (BEM: the block is the file's name, read as
  `styles['block__element']`), and its tests and local helpers beside them.
  The editor's folder also holds its draft
  (`training-plan-definition-draft.ts`), where a draft's problems sit
  (`draft-problems.ts`) and how a draft is made into a training plan
  definition (`training-plan-definition-from-draft.ts`). `src/form/` is what
  the forms share: `useFormState`, a form's state with typed setters —
  `set(key, value)`, `field(key)`, and `list(key)`'s `add`, `remove`,
  `update`, `move` and `map` — through which a form hands each sub-form (a
  day row, an exercise row) the part of the state it edits; the parsing of a
  numeric field's text; and the `ProblemLine` under a field.

- `strength-web` — [the app](./strength-web/AGENTS.md), which composes core
  and react around a SMART shell: it reads the lifter's record, mints the ids,
  reads the clock and writes what core returns. Its homescreen tile is
  `strength` (`strength-dev` in a debug build).

## Rules

- **Code passes the FHIR resource around.** A program is a
  `TrainingPlanDefinition.Type`, a lifter's current load at an exercise an
  `ExerciseRequest.Type`, a workout a `WorkoutProcedure.Type`, a set an
  `ExerciseSetObservation.Type`; each is still the `fhir-r4` type it narrows,
  so it encodes through the `fhir-r4` schema as it is. Nothing else carries the exercise, load, sets and reps:
  read them with the getters.
- **Validation is the schema.** Every range, slug, uniqueness and "exactly
  one" check is a field schema, a refinement or a brand on the concept's
  `Schema`, and every refusal is a `ParseError` whose issues name their path
  (`orderDetail.0.extension.0.valueQuantity.value`) — decode with
  `errors: 'all'` to have every problem at once. An "exactly one" check
  (`checkArrayHasOneMatchingElement`, and `checkArrayHasOneExerciseParameter`
  on it) filters the array field it constrains, so its issues sit under that
  field: one check as `Schema.filter(check)`, several on one array through
  `filterArrayWithEveryCheck([...])`, which runs them as one refinement so
  every check reports. A refinement
  across fields (two days with one label) runs only once the fields it reads
  decode. The tagged errors are the checks that relate two resources, which
  no single value's schema can see:
  `ExerciseRequest.ExerciseNotInTrainingPlanDefinition` and
  `.ExerciseWithoutStartingLoad`,
  `WorkoutProcedure.DayNotInTrainingPlanDefinition` and
  `.ExerciseRequestNotOfTrainingPlanDefinition`,
  `PlannedWorkout.ExerciseNotRequestedOnce` and
  `.ExerciseNotInPlannedWorkout`, and
  `SubmittedWorkout.WorkoutStartedSinceSubmitted` and
  `.ExerciseChangedSinceSubmitted`.
- **Each `make` validates its own level.** A `TrainingPlanDefinition` is
  made from days already made, a day from exercises (definitions), an
  exercise (definition) from an `ExerciseConcept` and a progression rule, so
  an editor shows each row's problems where it makes the row, and the
  training plan definition's own (two days with one label, one exercise
  defined two ways) when it makes the training plan definition. An exercise
  changed on one day is changed on every day it is on, and a new row takes the
  definition of the exercise it is named like once that name is entered. A new
  row still makes the second when it had numbers before that name, entered or
  taken under an earlier one, or when the stored exercise it is named like is
  renamed from under it.
- **Each `Schema` decodes the decoded `fhir-r4` type.** Its encoded side is
  the `fhir-r4` type it narrows (`ServiceRequest.Type`, `Procedure.Type`,
  `Observation.Type`, `PlanDefinition.Type`, …), so a value from the
  `fhir-r4` client decodes directly and wire JSON decodes through
  `Schema.compose(<fhir-r4 Schema>, <lifting Schema>)`. The narrowing is
  built with `fhir-r4`'s `narrowFields` and `withMandatoryId` on
  `Schema.typeSchema` of the `fhir-r4` schema, which already checks every
  `fhir-r4` field, so the encoded side is declared rather than checked twice.
  A getter reads through what its schema guaranteed; on a value that never
  went through the schema it throws.
- **A training plan definition is the program; an `ExerciseRequest` is the
  lifter's state.** A `TrainingPlanDefinition` holds no load: it says how each exercise is run and how its load
  moves. The load lives on the `ExerciseRequest` — one per exercise the
  lifter is working at — and each is one load: a met attempt closes it
  (`completed`) and issues the next one heavier, a deload closes it
  (`revoked`) and issues the next one lighter, a load the lifter changes by
  hand closes it (`revoked`) and issues the next one at that load
  (`changeLoad`), and a change of program
  (`changeTrainingPlanDefinition`) revokes every one but those that already
  ask for the work it starts — the same exercise under the same name and the
  same training plan definition url, at the same load for the same sets ×
  reps — and issues one
  for each exercise left without. So restarting the training plan definition
  followed at the loads the lifter is at writes nothing, moving one lift's
  load reissues that lift alone, and a change to another training plan
  definition revokes them all. `revoked` is FHIR's "terminated prior to the
  known full completion of the intended actions", whatever ended it; the
  status each cause closes with is set in one place per cause in
  `exercise-request.ts`. Because every set logged against one is at its
  load, `consecutiveFailures` is just its trailing failed attempts, and the
  next one starts with none. A workout keeps reading against the
  `ExerciseRequest` it carried out, closed or not, so the history shows it at
  the load it was done at.
- **One program the lifter follows is one training plan definition, edited in
  place.** An edit to it — title, days, an exercise's name, sets × reps or
  rule, an exercise added or removed — is the same `PlanDefinition` rewritten
  under its `id` and `url`, and its start goes through
  `changeTrainingPlanDefinition` like any other: the workouts under the url
  still say which day is due (`nextDay` follows the latest one's label when a
  day still has it, else starts at the first day), each lift still asked the
  same work keeps its `ExerciseRequest` and its attempts — a load changed by
  hand included, since the start suggests the loads the lifter is at — and
  only a lift whose name, sets × reps or load moved, or that is added or
  removed, is reissued or revoked. A rename is a change to the work asked
  for: a request's `code` is what every set logged against it and every
  request progressed from it copy, so a renamed lift's request is reissued
  under the new name and its failure count starts again. A new training plan
  definition, under a new `id`, is a different program. What is given up: a
  workout's `instantiatesCanonical` names the program as it is now, not as it
  was when the workout was performed, so the rule in force then (why a deload
  came after three failures and not two) is not kept. What a workout asked
  for and whether it was met are still read off the `ExerciseRequest`s it
  carried out, which an edit never rewrites.
- **An exercise on several days is defined on each, identically.** A day
  carries its exercises (definitions) in full, so a day never names an
  exercise the training plan definition does not define;
  `TrainingPlanDefinition.Schema` refuses one exercise defined two ways and
  two days with one label. `TrainingPlanDefinition.exercisesOf` lists each
  exercise once.
- **Progression is judged per completed workout.** An attempt at an
  `ExerciseRequest` is a completed `WorkoutProcedure` that carried it out,
  with the sets logged against it (`basedOn`) in that workout (`partOf`);
  `attemptsAt` lists them in the order the workouts started. A workout still
  in progress is never judged, and a completed one with no set of the
  exercise is no attempt at it. An attempt is met when it has at least the
  sets asked for and each of the first that many reaches the reps asked for;
  more reps than asked for are recorded and count as met like the reps asked
  for, and extra sets count neither way. Success is derived, never stored.
  `TrainingPlanDefinition.nextDay` follows the latest completed workout's
  day (`WorkoutProcedure.latestCompleted`) around the cycle.
- **A workout is written once, when it is submitted.** The app shows a
  `PlannedWorkout`, collects the reps of each set, and writes what
  `PlannedWorkout.submit` returns — nothing before. The ids are minted by the
  app (`PlannedWorkout.IdToMint` names each resource, and
  `ExerciseRequest.makeForEachExercise` asks per exercise) and passed in, so a
  retry that mints the same ids overwrites rather than duplicates.
- **A set has its own `effectivePeriod` when its span is known, and otherwise
  the whole workout's.** Strength's form times no set; WatchLifts' watch times
  most. `ExerciseSetObservation` alone says what a set with no span is stored
  with and puts the sets of an exercise in the order done (`performedIn`). A
  set over the whole workout says when it was done only by its `id`, so every
  app mints an exercise's set ids to sort in set order.
- **An exercise with no set entered is no attempt:** its `ExerciseRequest` is
  left untouched (a hold), while the workout still completes the day.
- **Only the latest workout is corrected or removed, and it is rewritten
  whole.** The requests the latest workout issued have had nothing lifted
  against them, so reversing it touches only what it wrote.
  `SubmittedWorkout.remove` withdraws the `Procedure` and every set
  (`entered-in-error`, never deleted), sets each request the workout closed
  back to `active` under its id, so its earlier attempts and "failure N of
  M" count as before, and withdraws each request the workout issued.
  `SubmittedWorkout.correct` is that removal followed by
  `PlannedWorkout.submit` with the corrected sets, as one write: the
  `Procedure` keeps its id, start and end; a set whose reps or period changed,
  or that is now clean where it was not or the other way, becomes
  `corrected`, and one left alone stays as it is; when a set is no
  longer entered those after it move up one, each with its own span and
  whether it was clean, and the last id is withdrawn (ids are positional); a
  set added has no span; a request
  still issued keeps its id, rewritten at the corrected load with the same
  `authoredOn`; and one no longer issued is withdrawn. Nothing on a resource
  says it was corrected beyond those statuses and the server's version
  history. A request that `replaces` the one the workout carried out is the
  workout's own when its `authoredOn` is the workout's end; a change of the
  lift's weight by hand (`changeLoad`) replaces a request too, at another
  instant, and is a change since. Decisions are made again by the rule as
  the program has it now, which an edit in place may have moved: correcting
  one lift then also rewrites the next request of every other lift whose
  rule the edit touched. Both
  refuse once another workout has started or a request the workout closed or
  issued has changed (a hand change of its weight, or an edit that reissued
  it), and a workout the program, edited in place, no longer matches (its
  day or one of its lifts gone) can be neither, which `latest` says; both are written as one FHIR
  `transaction`, so no reader ever plans from part of one.
- **Loads carry their unit, and a rule moves only its own unit.** A
  progression rule's `increment`, `minimumLoad` and `loadStep` are in its
  `unit`, the same UCUM code a `Load` carries; `ExerciseRequest.make` and
  `progress` refuse a load in the other unit rather than convert. A deload rounds down to a multiple of `loadStep`
  and never goes below `minimumLoad` (StrongLifts: 5 lb steps, the 45 lb
  bar); a deload that cannot lower the load holds instead. The StrongLifts
  template is pounds only.
- **Only live resources decode, and a withdrawn one is left out first.** A
  retracted `Observation` (fhir-r4's `Observation.RETRACTED_STATUSES`) fails
  to decode as an `ExerciseSetObservation`, and a `Procedure` in any status
  but `in-progress` or `completed` fails to decode as a `WorkoutProcedure`,
  with a message that says so. An `ExerciseRequest`'s status is not narrowed
  — the training record searches `status=active`. A read
  (`strength-record`) leaves every withdrawn resource out before decoding —
  a retracted `Observation`, a `Procedure` in
  `WorkoutProcedure.WITHDRAWN_STATUS` and a `ServiceRequest` in
  `ExerciseRequest.WITHDRAWN_STATUS` (both `entered-in-error`) — so it is in
  no list and is not counted unreadable. A heart rate `partOf` a workout is
  told from a set by its code before either is decoded, so it is never counted
  as a set that can't be read. Each lifting
  resource is found by the search parameter its wire shape fills: a
  training plan definition by `topic` (`StrengthFeature.TOKEN`), an
  `ExerciseRequest` or a workout by `category` (the same token) and by
  `instantiates-canonical` (the training plan definition url), and a set by
  `based-on` (its `ServiceRequest`) or `part-of` (its workout's
  `Procedure`).
- **The wire shapes.** A `PlanDefinition` is `active`, its `url`
  `WILDFLOWER_CANONICAL_BASE/PlanDefinition/<id>` (an edit rewrites it under
  both), the `strength-training`
  feature as `topic`, one `action` per day (the label as its `title`), each
  with one nested `action` per exercise (definition): the `ExerciseConcept`,
  `sets` and `reps` exercise parameter concepts as its `code`, and the rule as a
  `LiftingProgression` extension. An exercise `ServiceRequest` is `active`
  until `completed` (met) or `revoked` (a deload, or a change of program),
  `active` again when the workout that closed it is taken back, and
  `entered-in-error` when the workout that issued it is; intent `plan`, priority `routine`, the `strength-training` feature as
  `category`, the exercise as `code`, one `orderDetail` per exercise
  parameter (`load`, `sets`, `reps`), `instantiatesCanonical` the training
  plan definition url, `replaces` the `ServiceRequest` it succeeds,
  `authoredOn` when issued. A workout
  `Procedure` is `in-progress` until `completed`, and `entered-in-error`
  once removed, the `strength-training`
  feature as `category`, its day's label as `code` in
  `WildflowerCodeSystem.TrainingPlanDefinitionDay` (what a generic viewer
  labels it by; the training plan definition url beside it says which program
  the label belongs to, whose days an edit may since have relabelled),
  `instantiatesCanonical` the training plan definition url, `basedOn`
  the `ServiceRequest`s it carries out, and `performedPeriod` its span. A set
  `Observation` is `final`, `corrected` once its reps, its span or whether it
  was clean are put right and
  `entered-in-error` once its workout is removed or a correction leaves it
  not done, in the `activity` category
  (`Observation.ACTIVITY_CATEGORY`, as the Physical Activity IG files
  exercise) with the exercise name as `code.text` so a generic viewer can
  label it, `basedOn` its `ServiceRequest`, `partOf` its workout's
  `Procedure`, `effectivePeriod` the set's span (the workout's when
  the set's isn't known) and `valueInteger` the reps. A set made in full but
  not clean has the reps it made and one `component` beside them: `clean`
  (`WildflowerCodeSystem.ExerciseForm`) with a `valueBoolean` of `false`. A
  clean set has no such component, and a set without one reads as clean. A heart rate
  `Observation` is `final`, `entered-in-error` once its workout is removed and
  untouched by a correction, in the `vital-signs` category as FHIR Sync for
  Pebble files the watch's, with the exercise as its one `component`: LOINC's
  `73985-4`, Exercise activity, for the set of it, `rest-after`
  (`WildflowerCodeSystem.ExerciseRelation`) for the rest that followed one or
  followed a warm-up for it, and `warm-up-for` (the same system) for a warm-up
  before its first set, with the same said in words in `note`, `partOf` its workout's `Procedure` and never `basedOn` a
  `ServiceRequest`, `effectivePeriod` from its first sample to the end of the
  set or rest, and `valueSampledData` the readings, `E` where there is none.
  An exercise parameter concept carries its value in an
  `ExerciseParameterValue` extension — `valueQuantity` for a load, `valueInteger` for a count.
- **Instants are UTC.** Every `performedPeriod` and `effectivePeriod` bound
  decodes to a `DateTime.Utc` and re-encodes as a UTC instant (see the
  consumer gotcha below), and nothing here reads a local time of day: which
  sets belong together is the workout they are `partOf`, not a calendar date.
- **Wire urls live in `fhir-r4`, codes here.** The extension urls
  (`WildflowerExtension.LiftingProgression`, `.ExerciseParameterValue`), the
  code-system urls (`WildflowerCodeSystem.Exercise`, `.ExerciseParameter`,
  `.Feature`, `.TrainingPlanDefinitionDay`) and `WILDFLOWER_CANONICAL_BASE`
  are in `fhir-r4`'s `terminology.ts`; the exercise parameter codes (`ExerciseParameter.Code`),
  the feature code (`StrengthFeature.CODE`) and the rule's sub-extension names
  (`TrainingPlanDefinition.ProgressionRule.Part`) are here. All of them are persisted wire format —
  append, don't rename. The rule's `unit` part is a `valueString`, not a
  `valueCode`: fhir-r4 leaves the `code` datatype unregistered, so a
  `valueCode` fails to encode.
- **Generic FHIR helpers belong to `fhir-r4`.** A one-coding concept
  (`CodeableConcept.make`), the single coding in a system
  (`CodeableConcept.onlyCodingIn`), the single extension at a url and an
  empty one to fill (`Extension.onlyAt`, `Extension.emptyAt`), a relative
  reference and the id it names (`IdentifierAndReference.referenceTo`,
  `referencedIdOf`), the `activity` category (`Observation.ACTIVITY_CATEGORY`)
  and field narrowing (`narrowFields`) are there; add the next one there too,
  with its test.
- **This package is a `fhir-r4` consumer**, so every
  [consumer gotcha](../../slices/fhir/fhir-r4/docs/Consumer%20Gotchas%20Reference.md)
  applies. A decoded `Coding.system` is a `URL` (compare with
  `Coding.isInSystem`); the `Quantity` and `Period` choice slots
  (`valueQuantity`, `effectivePeriod`, `performedPeriod`) type as `any`, so
  they are decoded through `Schema.typeSchema(…)` of a narrowed schema
  (`Load.Schema`, a set's or a workout's span); and a `dateTime` re-encodes as
  a UTC instant. `vp pack` (not `vp check`) is the gate for the TS2883 dts
  trap: run `vp run -F @wildflowerhealthio/strength-core build` when a schema's types change.
  Every exported `Schema` is annotated with its `Type` for the same reason.
- **Property tests build through the `make`s.** A generated training plan
  definition, `ExerciseRequest`, workout or set is made from generated
  inputs, never by `Arbitrary.make` over a narrowed schema (whose refinements
  a random resource almost never meets). fhir-r4's `Extension` schema is
  costly to check, and decoding a training plan definition checks every
  exercise (definition)'s rule extension on every day, so keep generated
  ones small and wire round trips few. A lifter's whole record is built the
  same way, workout by workout through `PlannedWorkout.submit`
  (`startedLifterRecord`, `afterWorkout` and
  `afterTrainingPlanDefinitionChange` in the test helpers; `withRemoved` and
  `withCorrected` give the record as it reads after a removal or a
  correction).

## References

- [Architecture / slice layering](../../slices/AGENTS.md)
- [fhir-r4 Consumer Gotchas Reference](../../slices/fhir/fhir-r4/docs/Consumer%20Gotchas%20Reference.md)
- [Property Testing Reference](../../docs/Testing/Property%20Testing%20Reference.md) — property tests are the default here
