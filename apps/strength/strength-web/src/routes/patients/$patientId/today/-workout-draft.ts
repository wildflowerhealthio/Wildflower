import { KeyValueStore } from '@effect/platform'
import {
  ExerciseConcept,
  type PlannedWorkout,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core-js'
import type { WorkoutEntry } from '@wildflowerhealthio/strength-react'
import { Effect, Layer, Option, Schema } from 'effect'

/**
 * Which planned workout a draft was entered for: the lifter, the training
 * plan definition's url, the day, and per exercise in order its active
 * `ExerciseRequest` and how many attempts at it are on the record. A load
 * that moves issues a new `ExerciseRequest`, and a workout logged at a held
 * load adds an attempt, so the identity changes whenever the workout due
 * does — even the same day at the same loads.
 */
const PlannedWorkoutIdentity = Schema.Struct({
  patientId: Schema.String,
  trainingPlanDefinitionUrl: Schema.String,
  dayLabel: Schema.String,
  exerciseRequests: Schema.Array(
    Schema.Struct({ id: Schema.String, attemptCount: Schema.NonNegativeInt })
  ),
})
type PlannedWorkoutIdentity = typeof PlannedWorkoutIdentity.Type

/** The identity of `plannedWorkout`, due for the lifter `patientId`. */
const makePlannedWorkoutIdentity = ({
  patientId,
  plannedWorkout,
}: {
  readonly patientId: string
  readonly plannedWorkout: PlannedWorkout.Type
}): PlannedWorkoutIdentity => ({
  patientId,
  trainingPlanDefinitionUrl: plannedWorkout.trainingPlanDefinition.url,
  dayLabel: TrainingPlanDefinition.Day.labelOf(plannedWorkout.trainingPlanDefinitionDay),
  exerciseRequests: plannedWorkout.plannedWorkoutExercises.map(({ exerciseRequest, attempts }) => ({
    id: exerciseRequest.id,
    attemptCount: attempts.length,
  })),
})

const isSamePlannedWorkout = Schema.equivalence(PlannedWorkoutIdentity)

/** An exercise id: a slug, as `ExerciseConcept.idFromName` makes one of itself. */
const ExerciseId = Schema.String.pipe(
  Schema.filter((id) => id !== '' && ExerciseConcept.idFromName(id) === id)
)

/**
 * The sets entered of one planned workout and its start, kept until it is
 * submitted: a set not done is `null`, the start an ISO instant or `null`.
 */
const WorkoutDraft = Schema.Struct({
  plannedWorkoutIdentity: PlannedWorkoutIdentity,
  workoutEntry: Schema.Struct({
    enteredSetRepsByExerciseId: Schema.Record({
      key: ExerciseId,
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
 * What was entered of the planned workout `plannedWorkoutIdentity` names, if
 * its lifter's draft is for it. A draft for another planned workout, or one
 * that does not decode, is removed and reads as none, as does a store that
 * refuses the read.
 */
const readWorkoutDraft = (
  plannedWorkoutIdentity: PlannedWorkoutIdentity
): Effect.Effect<Option.Option<WorkoutEntry>, never, KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const store = yield* workoutDraftStore
    const key = workoutDraftKeyOf(plannedWorkoutIdentity.patientId)
    const keptWorkoutDraft = yield* store
      .get(key)
      .pipe(Effect.catchTag('ParseError', () => Effect.succeedNone))
    const resumedWorkoutDraft = Option.filter(keptWorkoutDraft, (workoutDraft) =>
      isSamePlannedWorkout(workoutDraft.plannedWorkoutIdentity, plannedWorkoutIdentity)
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
 * Keep `workoutEntry` as its lifter's draft of `plannedWorkoutIdentity`,
 * replacing any other. An entry with no start has no set entered, so there
 * is nothing to keep: the lifter's draft is removed instead.
 */
const writeWorkoutDraft = (workoutDraft: {
  readonly plannedWorkoutIdentity: PlannedWorkoutIdentity
  readonly workoutEntry: WorkoutEntry
}): Effect.Effect<void, never, KeyValueStore.KeyValueStore> => {
  const { patientId } = workoutDraft.plannedWorkoutIdentity
  return Option.isNone(workoutDraft.workoutEntry.start)
    ? removeWorkoutDraft(patientId)
    : Effect.flatMap(workoutDraftStore, (store) =>
        store.set(workoutDraftKeyOf(patientId), workoutDraft)
      ).pipe(Effect.catchAll(logRefusal('keep')))
}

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
  makePlannedWorkoutIdentity,
  PlannedWorkoutIdentity,
  readWorkoutDraft,
  removeWorkoutDraft,
  runOnLocalStorage,
  WorkoutDraft,
  workoutDraftKeyOf,
  writeWorkoutDraft,
}
