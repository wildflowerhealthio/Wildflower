# AGENTS.md — apps/strength

**Strength**, a SMART-on-FHIR strength-training app: the app itself is
[`strength-web`](./strength-web/AGENTS.md), published at
<https://strength.wildflowerhealth.io/>, and the package beside it is the
screens it composes.

The lifting itself — a program as FHIR resources, the workout due, the
progression decision, and the reads of a lifter's record — is the
[`strength` slice](../../slices/strength/AGENTS.md)'s, which WatchLifts'
settings page builds on too. Its rules apply to everything here.

## Packages

- `strength-react` — the screens, over `strength-core`'s types as plain props
  and callbacks:
  - `PlannedWorkoutView` — the `PlannedWorkout` due: its day, and per
    exercise the load, sets × reps and "failure N of M", with a button per
    set (tap to enter the reps asked for, again to take one off). One "Submit
    workout" hands back a `WorkoutSubmission` — the reps per set by exercise
    id and the workout's span, read from the `now` it is passed — which is
    what `PlannedWorkout.submit` takes beside the lifter and `mintId`.
    `setsFixed` disables the set buttons alone, for the retry of a failed
    write.
  - `SubmittedWorkoutView` — what `PlannedWorkout.submit` returned: per
    exercise its decision, old → new load and the reps entered.
  - `StartTrainingPlanDefinitionView` — choose among training plan
    definitions and enter a starting load per exercise, each checked by its
    rule's `startingLoadSchema`; hands back the training plan definition and
    its `ExerciseRequest.StartingLoads` for `makeForEachExercise` or
    `changeTrainingPlanDefinition`. It starts the editor's training plan
    definitions too, with the lifter's current loads suggested.
  - `TrainingPlanDefinitionEditor` — a draft of title, days and exercise
    rows (name, sets, reps, unit and rule), made level by level through each
    `make`, every refusal shown under the field its issue path names, with a
    `role="alert"` count; hands back the made `TrainingPlanDefinition.Type`.
  - `WorkoutHistoryView` — the completed workouts, newest first, one group
    per workout: its day and date, and per exercise the load, sets × reps,
    reps per set and met / failed (`ExerciseRequest.isMetBy`).

  Writing screens take `pending` (controls disabled) and `error` (an
  `ErrorBanner`). Nothing here fetches, mints an id or reads a clock it was
  not passed.

  Each screen is a folder of `src/` — `planned-workout/`,
  `submitted-workout/`, `start-training-plan-definition/`,
  `training-plan-definition-editor/` and `workout-history/` — holding its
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

## References

- [slices/strength/AGENTS.md](../../slices/strength/AGENTS.md) — `strength-core`, `strength-record` and the rules of the lifting resources
- [Architecture / slice layering](../../slices/AGENTS.md)
- [Property Testing Reference](../../docs/Testing/Property%20Testing%20Reference.md) — property tests are the default here
