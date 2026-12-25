import { KeyValueStore, type Error as PlatformError } from '@effect/platform'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  ExerciseRequest,
  type ExerciseSetObservation,
  PlannedWorkout,
  StrongLifts5x5,
  type WorkoutProcedure,
} from '@wildflowerhealthio/strength-core'
import {
  AUTHORED_ON,
  exerciseIdArb,
  made,
  SUBJECT,
} from '@wildflowerhealthio/strength-core/test-helpers'
import type { WorkoutEntry } from '@wildflowerhealthio/strength-react'
import { Arbitrary, DateTime, Duration, Effect, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  makePlannedWorkoutIdentity,
  PlannedWorkoutIdentity,
  readWorkoutDraft,
  removeWorkoutDraft,
  WORKOUT_DRAFT_RESUMABLE_FOR,
  WorkoutDraft,
  workoutDraftKeyOf,
  writeWorkoutDraft,
} from './-workout-draft.ts'

const plannedWorkoutIdentityArb = Arbitrary.make(PlannedWorkoutIdentity)
/**
 * A draft as Today keeps one: sets under exercise ids, and a start, which an
 * entry has once a set is entered, in this century or the next.
 */
const workoutDraftArb = fc.record({
  plannedWorkoutIdentity: plannedWorkoutIdentityArb,
  workoutEntry: fc.record({
    enteredSetRepsByExerciseId: fc.dictionary(
      exerciseIdArb,
      fc.array(Arbitrary.make(Schema.OptionFromNullOr(Schema.NonNegativeInt)), { maxLength: 8 }),
      { maxKeys: 4 }
    ),
    start: fc
      .date({ min: new Date('2000-01-01'), max: new Date('2100-01-01'), noInvalidDate: true })
      .map((date) => Option.some(DateTime.unsafeMake(date))),
  }),
})
const isSamePlannedWorkout = Schema.equivalence(PlannedWorkoutIdentity)
/** Two entries alike as Effect data, by the schema's equivalence rather than `toEqual` over their own fields. */
const isSameWorkoutEntry = Schema.equivalence(WorkoutDraft.fields.workoutEntry)

/** Any time a read is made at, where the draft read has no start to match. */
const SOME_TIME = DateTime.unsafeMake('2026-09-21T17:30:00Z')

/** A read of `workoutDraft`'s planned workout at the draft's own start. */
const atStartOf = (workoutDraft: {
  readonly plannedWorkoutIdentity: PlannedWorkoutIdentity
  readonly workoutEntry: WorkoutEntry
}): { readonly plannedWorkoutIdentity: PlannedWorkoutIdentity; readonly now: DateTime.Utc } => ({
  plannedWorkoutIdentity: workoutDraft.plannedWorkoutIdentity,
  now: Option.getOrElse(workoutDraft.workoutEntry.start, () => SOME_TIME),
})

/** Run `effect` over one empty store in memory, as the page's `localStorage` starts. */
const runOnMemory = <A>(effect: Effect.Effect<A, never, KeyValueStore.KeyValueStore>): A =>
  Effect.runSync(Effect.provide(effect, KeyValueStore.layerMemory))

/** What the store holds under the lifter `patientId`'s draft key. */
const keptUnder = (
  patientId: string
): Effect.Effect<Option.Option<string>, PlatformError.PlatformError, KeyValueStore.KeyValueStore> =>
  Effect.flatMap(KeyValueStore.KeyValueStore, (store) => store.get(workoutDraftKeyOf(patientId)))

/** A store that refuses every call, as a browser in private mode or over its quota may. */
const refusingStoreLayer = KeyValueStore.layerStorage(() => ({
  length: 0,
  clear: refuse,
  getItem: refuse,
  key: refuse,
  removeItem: refuse,
  setItem: refuse,
}))

function refuse(): never {
  throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
}

describe('workout draft', () => {
  it('should read back the entry written for the same planned workout', () => {
    fc.assert(
      fc.property(workoutDraftArb, (workoutDraft) => {
        const resumedEntry = runOnMemory(
          Effect.zipRight(
            writeWorkoutDraft(workoutDraft),
            readWorkoutDraft(atStartOf(workoutDraft))
          )
        )

        expect(
          Option.getEquivalence(isSameWorkoutEntry)(
            resumedEntry,
            Option.some(workoutDraft.workoutEntry)
          )
        ).toBe(true)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should resume a draft up to 12 hours after its start, and remove one any older', () => {
    const resumableForMillis = Duration.toMillis(WORKOUT_DRAFT_RESUMABLE_FOR)
    fc.assert(
      fc.property(
        workoutDraftArb,
        fc.oneof(
          fc.constantFrom(0, resumableForMillis, resumableForMillis + 1),
          fc.integer({ min: 0, max: 30 * resumableForMillis })
        ),
        (workoutDraft, millisSinceStart) => {
          const { plannedWorkoutIdentity } = workoutDraft
          const { now: start } = atStartOf(workoutDraft)
          const [resumedEntry, keptAfter] = runOnMemory(
            Effect.gen(function* () {
              yield* writeWorkoutDraft(workoutDraft)
              const resumed = yield* readWorkoutDraft({
                plannedWorkoutIdentity,
                now: DateTime.add(start, { millis: millisSinceStart }),
              })
              const after = yield* keptUnder(plannedWorkoutIdentity.patientId)
              return [resumed, after] as const
            }).pipe(Effect.orDie)
          )

          const resumable = millisSinceStart <= resumableForMillis
          expect({
            resumed: Option.isSome(resumedEntry),
            kept: Option.isSome(keptAfter),
          }).toEqual({ resumed: resumable, kept: resumable })
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should keep nothing for an entry with no set entered, removing the draft before it', () => {
    fc.assert(
      fc.property(workoutDraftArb, (workoutDraft) => {
        const { plannedWorkoutIdentity } = workoutDraft
        const [resumedEntry, keptAfter] = runOnMemory(
          Effect.gen(function* () {
            yield* writeWorkoutDraft(workoutDraft)
            yield* writeWorkoutDraft({
              plannedWorkoutIdentity,
              workoutEntry: { enteredSetRepsByExerciseId: {}, start: Option.none() },
            })
            return [
              yield* readWorkoutDraft(atStartOf(workoutDraft)),
              yield* keptUnder(plannedWorkoutIdentity.patientId),
            ] as const
          }).pipe(Effect.orDie)
        )

        expect(resumedEntry).toEqual(Option.none())
        expect(keptAfter).toEqual(Option.none())
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should read nothing for another planned workout of the lifter, and remove the draft', () => {
    fc.assert(
      fc.property(
        workoutDraftArb,
        plannedWorkoutIdentityArb,
        (workoutDraft, otherPlannedWorkoutIdentity) => {
          const { patientId } = workoutDraft.plannedWorkoutIdentity
          const plannedWorkoutIdentityDue = { ...otherPlannedWorkoutIdentity, patientId }
          fc.pre(
            !isSamePlannedWorkout(plannedWorkoutIdentityDue, workoutDraft.plannedWorkoutIdentity)
          )

          const [keptBefore, resumedEntry, keptAfter] = runOnMemory(
            Effect.gen(function* () {
              yield* writeWorkoutDraft(workoutDraft)
              const before = yield* keptUnder(patientId)
              const resumed = yield* readWorkoutDraft({
                plannedWorkoutIdentity: plannedWorkoutIdentityDue,
                now: atStartOf(workoutDraft).now,
              })
              const after = yield* keptUnder(patientId)
              return [before, resumed, after] as const
            }).pipe(Effect.orDie)
          )

          expect(Option.isSome(keptBefore)).toBe(true)
          expect(resumedEntry).toEqual(Option.none())
          expect(keptAfter).toEqual(Option.none())
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should read nothing for an entry that does not decode, and remove it', () => {
    fc.assert(
      fc.property(plannedWorkoutIdentityArb, fc.string(), (plannedWorkoutIdentity, unreadable) => {
        const { patientId } = plannedWorkoutIdentity
        const [resumedEntry, keptAfter] = runOnMemory(
          Effect.gen(function* () {
            const store = yield* KeyValueStore.KeyValueStore
            yield* store.set(workoutDraftKeyOf(patientId), unreadable)
            const resumed = yield* readWorkoutDraft({ plannedWorkoutIdentity, now: SOME_TIME })
            const after = yield* keptUnder(patientId)
            return [resumed, after] as const
          }).pipe(Effect.orDie)
        )

        expect(resumedEntry).toEqual(Option.none())
        expect(keptAfter).toEqual(Option.none())
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should keep one draft per lifter, and remove only that lifter’s', () => {
    fc.assert(
      fc.property(workoutDraftArb, workoutDraftArb, (workoutDraft, otherLiftersDraft) => {
        fc.pre(
          workoutDraft.plannedWorkoutIdentity.patientId !==
            otherLiftersDraft.plannedWorkoutIdentity.patientId
        )

        const [resumedEntry, otherLiftersEntry] = runOnMemory(
          Effect.gen(function* () {
            yield* writeWorkoutDraft(workoutDraft)
            yield* writeWorkoutDraft(otherLiftersDraft)
            yield* removeWorkoutDraft(otherLiftersDraft.plannedWorkoutIdentity.patientId)
            return [
              yield* readWorkoutDraft(atStartOf(workoutDraft)),
              yield* readWorkoutDraft(atStartOf(otherLiftersDraft)),
            ] as const
          })
        )

        expect(
          Option.getEquivalence(isSameWorkoutEntry)(
            resumedEntry,
            Option.some(workoutDraft.workoutEntry)
          )
        ).toBe(true)
        expect(otherLiftersEntry).toEqual(Option.none())
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should read nothing and fail nothing on a store that refuses every call', () => {
    fc.assert(
      fc.property(workoutDraftArb, (workoutDraft) => {
        const resumedEntry = Effect.runSync(
          Effect.gen(function* () {
            yield* writeWorkoutDraft(workoutDraft)
            yield* removeWorkoutDraft(workoutDraft.plannedWorkoutIdentity.patientId)
            return yield* readWorkoutDraft(atStartOf(workoutDraft))
          }).pipe(Effect.provide(refusingStoreLayer))
        )

        expect(resumedEntry).toEqual(Option.none())
      }),
      { numRuns: numRunsFor({ base: 20 }) }
    )
  })
})

describe('makePlannedWorkoutIdentity', () => {
  const trainingPlanDefinition = StrongLifts5x5.trainingPlanDefinition('plan-1')
  /** What a lifter who has just started has on record, each request minted as `<prefix>-<exercise id>`. */
  const startedOnRecord = (serviceRequestIdPrefix: string): OnRecord => ({
    exerciseRequests: made(
      ExerciseRequest.makeForEachExercise({
        subject: SUBJECT,
        trainingPlanDefinition,
        startingLoads: StrongLifts5x5.STARTING_LOADS,
        mintServiceRequestId: (exerciseId) => `${serviceRequestIdPrefix}-${exerciseId}`,
        authoredOn: AUTHORED_ON,
      })
    ),
    workoutProcedures: [],
    exerciseSetObservations: [],
  })
  /** Workout A for a lifter just started (see {@link startedOnRecord}). */
  const firstPlannedWorkout = (serviceRequestIdPrefix: string): PlannedWorkout.Type =>
    made(
      PlannedWorkout.make({ trainingPlanDefinition, ...startedOnRecord(serviceRequestIdPrefix) })
    )

  it('should name the lifter, the plan, the day and each exercise’s active request', () => {
    expect(
      makePlannedWorkoutIdentity({ patientId: 'pat-1', plannedWorkout: firstPlannedWorkout('sr') })
    ).toEqual({
      patientId: 'pat-1',
      trainingPlanDefinitionUrl: trainingPlanDefinition.url,
      dayLabel: 'A',
      exerciseRequests: [
        { id: 'sr-squat', attemptCount: 0 },
        { id: 'sr-bench-press', attemptCount: 0 },
        { id: 'sr-barbell-row', attemptCount: 0 },
      ],
    })
  })

  const enteredAt = DateTime.unsafeMake('2026-09-21T17:30:00Z')

  it('should not resume a draft once the requests worked at are others', () => {
    const plannedWorkoutIdentity = makePlannedWorkoutIdentity({
      patientId: 'pat-1',
      plannedWorkout: firstPlannedWorkout('sr'),
    })
    const restartedPlannedWorkoutIdentity = makePlannedWorkoutIdentity({
      patientId: 'pat-1',
      plannedWorkout: firstPlannedWorkout('restarted'),
    })
    const workoutEntry = {
      enteredSetRepsByExerciseId: { squat: [Option.some(5)] },
      start: Option.some(enteredAt),
    }

    const [resumedForSame, resumedForRestarted] = runOnMemory(
      Effect.gen(function* () {
        yield* writeWorkoutDraft({ plannedWorkoutIdentity, workoutEntry })
        const forSame = yield* readWorkoutDraft({ plannedWorkoutIdentity, now: enteredAt })
        const forRestarted = yield* readWorkoutDraft({
          plannedWorkoutIdentity: restartedPlannedWorkoutIdentity,
          now: enteredAt,
        })
        return [forSame, forRestarted] as const
      })
    )

    expect(resumedForSame).toEqual(Option.some(workoutEntry))
    expect(resumedForRestarted).toEqual(Option.none())
  })

  it('should not resume a draft once a workout at the same loads is logged', () => {
    // Workout A missed at every lift holds every load, and workout B with no
    // set entered holds its own: workout A comes round again on the same requests.
    const plannedWorkoutA = firstPlannedWorkout('sr')
    const afterA = submittedOnto({
      onRecord: startedOnRecord('sr'),
      plannedWorkout: plannedWorkoutA,
      setRepsByExerciseId: { squat: [4], 'bench-press': [4], 'barbell-row': [4] },
      index: 0,
    })
    const plannedWorkoutB = made(PlannedWorkout.make({ trainingPlanDefinition, ...afterA }))
    const afterB = submittedOnto({
      onRecord: afterA,
      plannedWorkout: plannedWorkoutB,
      setRepsByExerciseId: {},
      index: 1,
    })
    const plannedWorkoutAAgain = made(PlannedWorkout.make({ trainingPlanDefinition, ...afterB }))

    const identityA = makePlannedWorkoutIdentity({
      patientId: 'pat-1',
      plannedWorkout: plannedWorkoutA,
    })
    const identityAAgain = makePlannedWorkoutIdentity({
      patientId: 'pat-1',
      plannedWorkout: plannedWorkoutAAgain,
    })

    expect(identityAAgain.exerciseRequests.map(({ id }) => id)).toEqual(
      identityA.exerciseRequests.map(({ id }) => id)
    )
    expect(identityAAgain.exerciseRequests.map(({ attemptCount }) => attemptCount)).toEqual([
      1, 1, 1,
    ])
    expect(isSamePlannedWorkout(identityA, identityAAgain)).toBe(false)
  })

  /** `onRecord` with `plannedWorkout` submitted as the `index`th workout, a day after the last. */
  const submittedOnto = ({
    onRecord,
    plannedWorkout,
    setRepsByExerciseId,
    index,
  }: {
    readonly onRecord: OnRecord
    readonly plannedWorkout: PlannedWorkout.Type
    readonly setRepsByExerciseId: PlannedWorkout.SetRepsByExerciseId
    readonly index: number
  }): OnRecord => {
    const start = DateTime.unsafeMake(Date.UTC(2026, 8, 21 + index, 17, 30))
    const submitted = made(
      PlannedWorkout.submit({
        plannedWorkout,
        subject: SUBJECT,
        start,
        end: DateTime.addDuration(start, '1 hour'),
        setRepsByExerciseId,
        mintId: (idToMint) =>
          idToMint.resourceType === 'Procedure'
            ? `workout-${index}`
            : `${idToMint.resourceType}-${index}-${idToMint.exerciseId}-${idToMint.resourceType === 'Observation' ? idToMint.setIndex : 0}`,
      })
    )
    const progressed = submitted.exerciseRequestProgresses.flatMap(({ decision, current, next }) =>
      decision === 'hold' ? [] : [current, ...Option.toArray(next)]
    )
    const progressedIds = new Set(progressed.map(({ id }) => id))
    return {
      exerciseRequests: [
        ...onRecord.exerciseRequests.filter(({ id }) => !progressedIds.has(id)),
        ...progressed,
      ],
      workoutProcedures: [...onRecord.workoutProcedures, submitted.workoutProcedure],
      exerciseSetObservations: [
        ...onRecord.exerciseSetObservations,
        ...submitted.exerciseSetObservations,
      ],
    }
  }
})

/** A lifter's requests, workouts and sets, as `PlannedWorkout.make` takes them. */
interface OnRecord {
  readonly exerciseRequests: readonly ExerciseRequest.Type[]
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
}
