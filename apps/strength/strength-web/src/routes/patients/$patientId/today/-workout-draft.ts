import { KeyValueStore } from '@effect/platform'
import { PlannedWorkoutIdentity, type WorkoutEntry } from '@wildflowerhealthio/strength-react'
import { DateTime, Duration, Effect, Layer, Option, Schema } from 'effect'

const isSamePlannedWorkout = Schema.equivalence(PlannedWorkoutIdentity)

/**
 * An `ExerciseRequest`'s id, which the sets entered against it are kept
 * under: a FHIR `id`, 1 to 64 of letters, digits, `-` and `.`. Sets under any
 * other key are left out when a draft is read, so a key such as `__proto__`,
 * which does not come back from storage as an ordinary key, is never relied on.
 */
const ExerciseRequestId = Schema.String.pipe(Schema.pattern(/^[A-Za-z0-9\-.]{1,64}$/))

/**
 * The sets entered of one planned workout, by the `ExerciseRequest` each was
 * entered against, and its start, kept until it is submitted: a set not done
 * is `null`, the start an ISO instant or `null`. Its lifter is the key it is
 * kept under ({@link workoutDraftKeyOf}).
 */
const WorkoutDraft = Schema.Struct({
  plannedWorkoutIdentity: PlannedWorkoutIdentity,
  workoutEntry: Schema.Struct({
    enteredSetRepsByExerciseRequestId: Schema.Record({
      key: ExerciseRequestId,
      value: Schema.Array(Schema.OptionFromNullOr(Schema.NonNegativeInt)),
    }),
    start: Schema.OptionFromNullOr(Schema.DateTimeUtc),
  }),
})

/** The key a lifter's one draft is kept under. */
const workoutDraftKeyOf = (patientId: string): string =>
  `wildflower.strength.workout-draft.${patientId}`

const workoutDraftStore = Effect.map(KeyValueStore.KeyValueStore, (store) =>
  store.forSchema(WorkoutDraft)
)

/** Log a store's refusal and carry on: the page works without a kept draft. */
const logRefusal =
  (operation: string) =>
  (refusal: unknown): Effect.Effect<void> =>
    Effect.logWarning(`Could not ${operation} the workout draft on this device`, refusal)

/**
 * How long after its start a draft is resumed: 12 hours, the time the watch
 * keeps workouts under way (`WORKOUTS_MAX_SECONDS` in WatchLifts'
 * `workouts.h`). Sets entered later are another day's lifting, and a
 * workout resumed past it would be written as one spanning days.
 */
const WORKOUT_DRAFT_RESUMABLE_FOR = Duration.hours(12)

/** Whether a draft started at `start` is still resumed at `now`: no more than {@link WORKOUT_DRAFT_RESUMABLE_FOR} after it. */
const isResumableAt = ({
  start,
  now,
}: {
  readonly start: Option.Option<DateTime.Utc>
  readonly now: DateTime.Utc
}): boolean =>
  Option.exists(start, (started) =>
    DateTime.lessThanOrEqualTo(now, DateTime.addDuration(started, WORKOUT_DRAFT_RESUMABLE_FOR))
  )

/**
 * What the lifter `patientId` entered of the planned workout
 * `plannedWorkoutIdentity` names, if their draft is for it and started no more than
 * {@link WORKOUT_DRAFT_RESUMABLE_FOR} before `now`. A draft for another
 * planned workout, an older one, or one that does not decode, is removed and
 * reads as none, as does a store that refuses the read.
 */
const readWorkoutDraft = ({
  patientId,
  plannedWorkoutIdentity,
  now,
}: {
  readonly patientId: string
  readonly plannedWorkoutIdentity: PlannedWorkoutIdentity
  readonly now: DateTime.Utc
}): Effect.Effect<Option.Option<WorkoutEntry>, never, KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const store = yield* workoutDraftStore
    const key = workoutDraftKeyOf(patientId)
    const keptWorkoutDraft = yield* store
      .get(key)
      .pipe(Effect.catchTag('ParseError', () => Effect.succeedNone))
    const resumedWorkoutDraft = Option.filter(
      keptWorkoutDraft,
      (workoutDraft) =>
        isSamePlannedWorkout(workoutDraft.plannedWorkoutIdentity, plannedWorkoutIdentity) &&
        isResumableAt({ start: workoutDraft.workoutEntry.start, now })
    )
    if (Option.isNone(resumedWorkoutDraft)) yield* store.remove(key)
    return Option.map(resumedWorkoutDraft, ({ workoutEntry }) => workoutEntry)
  }).pipe(
    Effect.catchAll((refusal) =>
      logRefusal('read')(refusal).pipe(Effect.as(Option.none<WorkoutEntry>()))
    )
  )

/** Remove the lifter `patientId`'s draft: its workout is written, or nothing of it is entered. */
const removeWorkoutDraft = (
  patientId: string
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  Effect.flatMap(workoutDraftStore, (store) => store.remove(workoutDraftKeyOf(patientId))).pipe(
    Effect.catchAll(logRefusal('remove'))
  )

/**
 * Keep `workoutEntry` as the lifter `patientId`'s draft of
 * `plannedWorkoutIdentity`, replacing any other. An entry with no start has no set entered, so there
 * is nothing to keep: the lifter's draft is removed instead.
 */
const writeWorkoutDraft = ({
  patientId,
  ...workoutDraft
}: {
  readonly patientId: string
  readonly plannedWorkoutIdentity: PlannedWorkoutIdentity
  readonly workoutEntry: WorkoutEntry
}): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  Option.isNone(workoutDraft.workoutEntry.start)
    ? removeWorkoutDraft(patientId)
    : Effect.flatMap(workoutDraftStore, (store) =>
        store.set(workoutDraftKeyOf(patientId), workoutDraft)
      ).pipe(Effect.catchAll(logRefusal('keep')))

/**
 * The page's `localStorage`. A browser that refuses even to hand it over
 * gets an empty store in memory instead, so nothing is kept and nothing
 * breaks.
 */
const localStorageLayer = Layer.unwrapEffect(
  Effect.try(() => globalThis.localStorage).pipe(
    Effect.map((storage) => KeyValueStore.layerStorage(() => storage))
  )
).pipe(
  Layer.tapError((refusal) => Effect.logWarning('This device refuses localStorage', refusal)),
  Layer.orElse(() => KeyValueStore.layerMemory)
)

/** Run a draft's read or write against the page's `localStorage`. */
const runOnLocalStorage = <A>(effect: Effect.Effect<A, never, KeyValueStore.KeyValueStore>): A =>
  Effect.runSync(Effect.provide(effect, localStorageLayer))

export {
  readWorkoutDraft,
  removeWorkoutDraft,
  runOnLocalStorage,
  WorkoutDraft,
  workoutDraftKeyOf,
  WORKOUT_DRAFT_RESUMABLE_FOR,
  writeWorkoutDraft,
}
