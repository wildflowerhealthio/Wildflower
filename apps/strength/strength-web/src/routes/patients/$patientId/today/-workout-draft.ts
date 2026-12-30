import { KeyValueStore, type Error as PlatformError } from '@effect/platform'
import { DateTime, Duration, Effect, Layer, Option, Schema } from 'effect'

/**
 * An `ExerciseRequest`'s id, which the sets entered against it are kept
 * under: a FHIR `id`, 1 to 64 of letters, digits, `-` and `.`. Sets under any
 * other key are left out when a draft is read, so a key such as `__proto__`,
 * which does not come back from storage as an ordinary key, is never relied on.
 */
const ExerciseRequestId = Schema.String.pipe(Schema.pattern(/^[A-Za-z0-9\-.]{1,64}$/))

/** A set done, as a draft keeps it: its reps, and whether it was clean. */
const KeptSet = Schema.Struct({ reps: Schema.NonNegativeInt, isClean: Schema.Boolean })

/**
 * A set done that a draft keeps as its reps alone, as a draft kept by an
 * earlier version of this page holds every set: it reads as clean.
 */
const KeptSetFromReps = Schema.transform(Schema.NonNegativeInt, Schema.typeSchema(KeptSet), {
  strict: true,
  decode: (reps) => ({ reps, isClean: true }),
  encode: ({ reps }) => reps,
})

/**
 * The sets entered of one planned workout, by the `ExerciseRequest` each was
 * entered against, its start and when a set was last entered or put right,
 * kept until it is submitted: a set not done is `null`, one done its reps and
 * whether it was clean ({@link KeptSet}, or {@link KeptSetFromReps} on a read),
 * the start an ISO instant or `null`. The sets are kept under
 * `enteredSetRepsByExerciseRequestId`, the name every kept draft has. Its
 * lifter and planned workout are the key it is kept under
 * ({@link workoutDraftKeyOf}).
 */
const WorkoutDraft = Schema.Struct({
  workoutEntry: Schema.Struct({
    enteredSetsByExerciseRequestId: Schema.propertySignature(
      Schema.Record({
        key: ExerciseRequestId,
        value: Schema.Array(Schema.OptionFromNullOr(Schema.Union(KeptSet, KeptSetFromReps))),
      })
    ).pipe(Schema.fromKey('enteredSetRepsByExerciseRequestId')),
    start: Schema.OptionFromNullOr(Schema.DateTimeUtc),
  }),
  lastEnteredAt: Schema.DateTimeUtc,
})
type WorkoutDraft = typeof WorkoutDraft.Type

/** What every draft's key starts with, and no other key this app keeps does. */
const WORKOUT_DRAFT_KEY_PREFIX = 'wildflower.strength.workout-draft.'

/** The key a lifter's draft of one planned workout (`plannedWorkoutKeyOf`) is kept under. */
const workoutDraftKeyOf = ({
  patientId,
  plannedWorkoutKey,
}: {
  readonly patientId: string
  readonly plannedWorkoutKey: string
}): string => `${WORKOUT_DRAFT_KEY_PREFIX}${patientId}.${plannedWorkoutKey}`

const workoutDraftStore = Effect.map(KeyValueStore.KeyValueStore, (store) =>
  store.forSchema(WorkoutDraft)
)

/** Log a store's refusal and carry on: the page works without a kept draft. */
const logRefusal =
  (operation: string) =>
  (refusal: unknown): Effect.Effect<void> =>
    Effect.logWarning(`Could not ${operation} the workout draft on this device`, refusal)

/**
 * How long a workout stays under way after its start: longer than anyone
 * lifts for, and short of the same hour the next day. Sets entered later are
 * another day's lifting, and would be written as one workout spanning days.
 */
const WORKOUT_UNDER_WAY_FOR = Duration.hours(12)

/** Whether a workout started at `start` is still under way at `now`: no more than {@link WORKOUT_UNDER_WAY_FOR} after it. */
const isUnderWayAt = ({
  start,
  now,
}: {
  readonly start: DateTime.Utc
  readonly now: DateTime.Utc
}): boolean => DateTime.lessThanOrEqualTo(now, DateTime.addDuration(start, WORKOUT_UNDER_WAY_FOR))

/** The draft kept under `workoutDraftKey` if it reads and has a start under way at `now`. */
const keptUnderWayAt = ({
  workoutDraftKey,
  now,
}: {
  readonly workoutDraftKey: string
  readonly now: DateTime.Utc
}): Effect.Effect<
  Option.Option<WorkoutDraft>,
  PlatformError.PlatformError,
  KeyValueStore.KeyValueStore
> =>
  workoutDraftStore.pipe(
    Effect.flatMap((store) => store.get(workoutDraftKey)),
    Effect.map(
      Option.filter(({ workoutEntry }) =>
        Option.exists(workoutEntry.start, (start) => isUnderWayAt({ start, now }))
      )
    ),
    Effect.catchTag('ParseError', () => Effect.succeedNone)
  )

/**
 * The draft kept under `workoutDraftKey`, if its workout is still under way
 * at `now`; one that does not decode, or a store that refuses the read, reads
 * as none. A read removes nothing.
 */
const readWorkoutDraft = (kept: {
  readonly workoutDraftKey: string
  readonly now: DateTime.Utc
}): Effect.Effect<Option.Option<WorkoutDraft>, never, KeyValueStore.KeyValueStore> =>
  keptUnderWayAt(kept).pipe(
    Effect.catchAll((refusal) =>
      logRefusal('read')(refusal).pipe(Effect.as(Option.none<WorkoutDraft>()))
    )
  )

/** Remove the draft kept under `workoutDraftKey`: its workout is written, or the lifter cleared it. */
const removeWorkoutDraft = (
  workoutDraftKey: string
): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  Effect.flatMap(workoutDraftStore, (store) => store.remove(workoutDraftKey)).pipe(
    Effect.catchAll(logRefusal('remove'))
  )

/** Keep `workoutDraft` under `workoutDraftKey`; one with no set entered is never resumed, and goes with the past ones. */
const writeWorkoutDraft = ({
  workoutDraftKey,
  workoutDraft,
}: {
  readonly workoutDraftKey: string
  readonly workoutDraft: WorkoutDraft
}): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  Effect.flatMap(workoutDraftStore, (store) => store.set(workoutDraftKey, workoutDraft)).pipe(
    Effect.catchAll(logRefusal('keep'))
  )

/**
 * Remove, of the drafts kept under `storedKeys`, every one that would not be
 * resumed at `now`, whoever's it is, so no patient id or reps outlive their
 * workout on the device. A key that is not a draft's is left alone.
 */
const removePastWorkoutDrafts = ({
  storedKeys,
  now,
}: {
  readonly storedKeys: readonly string[]
  readonly now: DateTime.Utc
}): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  Effect.forEach(
    storedKeys.filter((key) => key.startsWith(WORKOUT_DRAFT_KEY_PREFIX)),
    (workoutDraftKey) =>
      keptUnderWayAt({ workoutDraftKey, now }).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => removeWorkoutDraft(workoutDraftKey),
            onSome: () => Effect.void,
          })
        ),
        Effect.catchAll(logRefusal('read'))
      ),
    { discard: true }
  )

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

/** Every key in the page's `localStorage`, this app's or not; none when the browser refuses it. */
const localStorageKeys = (): readonly string[] =>
  Effect.runSync(
    Effect.try(() => Object.keys(globalThis.localStorage)).pipe(
      Effect.catchAll((refusal) => logRefusal('look for')(refusal).pipe(Effect.as([])))
    )
  )

export {
  isUnderWayAt,
  localStorageKeys,
  readWorkoutDraft,
  removePastWorkoutDrafts,
  removeWorkoutDraft,
  runOnLocalStorage,
  WORKOUT_UNDER_WAY_FOR,
  WorkoutDraft,
  workoutDraftKeyOf,
  writeWorkoutDraft,
}
