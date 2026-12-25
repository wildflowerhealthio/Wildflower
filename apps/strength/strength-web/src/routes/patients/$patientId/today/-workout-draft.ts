import { KeyValueStore } from '@effect/platform'
import { PlannedWorkoutIdentity } from '@wildflowerhealthio/strength-react'
import { DateTime, Duration, Effect, Layer, Option, pipe, Schema } from 'effect'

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
 * entered against, its start and when a set was last entered, kept until it
 * is submitted: a set not done is `null`, the start an ISO instant or `null`.
 * Its lifter is the key it is kept under ({@link workoutDraftKeyOf}).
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
  /** When a set was last entered or put right. */
  lastEnteredAt: Schema.DateTimeUtc,
})
type WorkoutDraft = typeof WorkoutDraft.Type

/** A kept draft's start alone, which reads whatever shape the rest was kept in. */
const WorkoutDraftStart = Schema.Struct({
  workoutEntry: Schema.Struct({ start: WorkoutDraft.fields.workoutEntry.fields.start }),
})

/** What every draft's key starts with, and no other key this app keeps does. */
const WORKOUT_DRAFT_KEY_PREFIX = 'wildflower.strength.workout-draft.'

/** The key a lifter's one draft is kept under. */
const workoutDraftKeyOf = (patientId: string): string => `${WORKOUT_DRAFT_KEY_PREFIX}${patientId}`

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

/**
 * Whether `workoutDraft` is resumed at `now` for the planned workout
 * `plannedWorkoutIdentity` names: it is for that one, and still under way.
 */
const isResumable = ({
  workoutDraft,
  plannedWorkoutIdentity,
  now,
}: {
  readonly workoutDraft: WorkoutDraft
  readonly plannedWorkoutIdentity: PlannedWorkoutIdentity
  readonly now: DateTime.Utc
}): boolean =>
  isSamePlannedWorkout(workoutDraft.plannedWorkoutIdentity, plannedWorkoutIdentity) &&
  Option.exists(workoutDraft.workoutEntry.start, (start) => isUnderWayAt({ start, now }))

/**
 * The lifter `patientId`'s draft, if it is resumed at `now` for the planned
 * workout `plannedWorkoutIdentity` names ({@link isResumable}). Any other,
 * one that does not decode, or a store that refuses the read, reads as none.
 *
 * @remarks
 * A read removes nothing: the tab reading may show an older record than the
 * one the draft was entered on. A draft not resumed is written over by the
 * lifter's next one, or removed once its workout is no longer under way
 * ({@link removePastWorkoutDrafts}).
 */
const readWorkoutDraft = ({
  patientId,
  plannedWorkoutIdentity,
  now,
}: {
  readonly patientId: string
  readonly plannedWorkoutIdentity: PlannedWorkoutIdentity
  readonly now: DateTime.Utc
}): Effect.Effect<Option.Option<WorkoutDraft>, never, KeyValueStore.KeyValueStore> =>
  workoutDraftStore.pipe(
    Effect.flatMap((store) => store.get(workoutDraftKeyOf(patientId))),
    Effect.map(
      Option.filter((workoutDraft) => isResumable({ workoutDraft, plannedWorkoutIdentity, now }))
    ),
    Effect.catchTag('ParseError', () => Effect.succeedNone),
    Effect.catchAll((refusal) =>
      logRefusal('read')(refusal).pipe(Effect.as(Option.none<WorkoutDraft>()))
    )
  )

/**
 * Remove the lifter `patientId`'s draft of `plannedWorkoutIdentity`: its
 * workout is written, or nothing of it is entered. A draft of another planned
 * workout, kept since by another tab, stays.
 */
const removeWorkoutDraft = ({
  patientId,
  plannedWorkoutIdentity,
}: {
  readonly patientId: string
  readonly plannedWorkoutIdentity: PlannedWorkoutIdentity
}): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  Effect.gen(function* () {
    const store = yield* workoutDraftStore
    const key = workoutDraftKeyOf(patientId)
    const keptWorkoutDraft = yield* store.get(key)
    if (
      Option.exists(keptWorkoutDraft, (kept) =>
        isSamePlannedWorkout(kept.plannedWorkoutIdentity, plannedWorkoutIdentity)
      )
    )
      yield* store.remove(key)
  }).pipe(
    // Not a draft this tab kept, so not one it lets go.
    Effect.catchTag('ParseError', () => Effect.void),
    Effect.catchAll(logRefusal('remove'))
  )

/**
 * Keep `workoutDraft` as the lifter `patientId`'s draft, replacing any other.
 * An entry with no start has no set entered, so there is nothing to keep: the
 * draft of that planned workout is removed instead.
 */
const writeWorkoutDraft = ({
  patientId,
  workoutDraft,
}: {
  readonly patientId: string
  readonly workoutDraft: WorkoutDraft
}): Effect.Effect<void, never, KeyValueStore.KeyValueStore> =>
  Option.isNone(workoutDraft.workoutEntry.start)
    ? removeWorkoutDraft({
        patientId,
        plannedWorkoutIdentity: workoutDraft.plannedWorkoutIdentity,
      })
    : Effect.flatMap(workoutDraftStore, (store) =>
        store.set(workoutDraftKeyOf(patientId), workoutDraft)
      ).pipe(Effect.catchAll(logRefusal('keep')))

/**
 * Remove, of the drafts kept under `storedKeys`, every lifter's whose workout
 * is no longer under way at `now`, so no patient id or reps outlive it on the
 * device. A key that is not a draft's is left alone, and so is a draft still
 * under way, in whatever shape another version of the app kept it: only its
 * start is read. One with no readable start can never be resumed, and goes.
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
    (key) =>
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore
        const start = yield* store
          .forSchema(WorkoutDraftStart)
          .get(key)
          .pipe(
            Effect.map(Option.flatMap(({ workoutEntry }) => workoutEntry.start)),
            Effect.catchTag('ParseError', () => Effect.succeedNone)
          )
        if (!Option.exists(start, (started) => isUnderWayAt({ start: started, now })))
          yield* store.remove(key)
      }).pipe(Effect.catchAll(logRefusal('remove'))),
    { discard: true }
  )

const decodeWorkoutDraft = Schema.decodeOption(Schema.parseJson(WorkoutDraft))

/**
 * Whether `event`, another tab's change to storage, changed what the lifter
 * `patientId` has entered of the planned workout `plannedWorkoutIdentity`
 * names: a draft of it still under way was kept, or removed because its
 * workout was submitted or its last set made not done. A draft of another
 * planned workout written over it, and a past one removed, change nothing of
 * what was entered.
 */
const isWorkoutDraftChange = ({
  event,
  patientId,
  plannedWorkoutIdentity,
  now,
}: {
  readonly event: StorageEvent
  readonly patientId: string
  readonly plannedWorkoutIdentity: PlannedWorkoutIdentity
  readonly now: DateTime.Utc
}): boolean =>
  event.key === workoutDraftKeyOf(patientId) &&
  pipe(
    Option.fromNullable(event.newValue ?? event.oldValue),
    Option.flatMap((keptOrRemoved) => decodeWorkoutDraft(keptOrRemoved)),
    Option.exists((workoutDraft) => isResumable({ workoutDraft, plannedWorkoutIdentity, now }))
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
  isWorkoutDraftChange,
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
