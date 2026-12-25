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
  afterLoadChange,
  AUTHORED_ON,
  made,
  plannedWorkoutOf,
  startedLifterRecord,
  SUBJECT,
} from '@wildflowerhealthio/strength-core/test-helpers'
import {
  PlannedWorkoutIdentity,
  plannedWorkoutIdentityOf,
  type WorkoutEntry,
} from '@wildflowerhealthio/strength-react'
import { Arbitrary, DateTime, Duration, Effect, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  readWorkoutDraft,
  removeWorkoutDraft,
  WORKOUT_DRAFT_RESUMABLE_FOR,
  WorkoutDraft,
  workoutDraftKeyOf,
  writeWorkoutDraft,
} from './-workout-draft.ts'

const plannedWorkoutIdentityArb = Arbitrary.make(PlannedWorkoutIdentity)
/**
 * A draft as Today keeps one, with its lifter: sets under `ExerciseRequest`
 * ids, and a start, which an entry has once a set is entered, in this century
 * or the next.
 */
const workoutDraftArb = fc.record({
  patientId: fc.string(),
  plannedWorkoutIdentity: plannedWorkoutIdentityArb,
  workoutEntry: fc.record({
    enteredSetRepsByExerciseRequestId: fc.dictionary(
      fc.stringMatching(/^[A-Za-z0-9\-.]{1,64}$/),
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

/** A read of `workoutDraft`'s planned workout, for its lifter, at the draft's own start. */
const atStartOf = (workoutDraft: {
  readonly patientId: string
  readonly plannedWorkoutIdentity: PlannedWorkoutIdentity
  readonly workoutEntry: WorkoutEntry
}): {
  readonly patientId: string
  readonly plannedWorkoutIdentity: PlannedWorkoutIdentity
  readonly now: DateTime.Utc
} => ({
  patientId: workoutDraft.patientId,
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
          const { patientId, plannedWorkoutIdentity } = workoutDraft
          const { now: start } = atStartOf(workoutDraft)
          const [resumedEntry, keptAfter] = runOnMemory(
            Effect.gen(function* () {
              yield* writeWorkoutDraft(workoutDraft)
              const resumed = yield* readWorkoutDraft({
                patientId,
                plannedWorkoutIdentity,
                now: DateTime.add(start, { millis: millisSinceStart }),
              })
              const after = yield* keptUnder(patientId)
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
        const { patientId, plannedWorkoutIdentity } = workoutDraft
        const [resumedEntry, keptAfter] = runOnMemory(
          Effect.gen(function* () {
            yield* writeWorkoutDraft(workoutDraft)
            yield* writeWorkoutDraft({
              patientId,
              plannedWorkoutIdentity,
              workoutEntry: { enteredSetRepsByExerciseRequestId: {}, start: Option.none() },
            })
            return [
              yield* readWorkoutDraft(atStartOf(workoutDraft)),
              yield* keptUnder(patientId),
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
        (workoutDraft, plannedWorkoutIdentityDue) => {
          const { patientId } = workoutDraft
          fc.pre(
            !isSamePlannedWorkout(plannedWorkoutIdentityDue, workoutDraft.plannedWorkoutIdentity)
          )

          const [keptBefore, resumedEntry, keptAfter] = runOnMemory(
            Effect.gen(function* () {
              yield* writeWorkoutDraft(workoutDraft)
              const before = yield* keptUnder(patientId)
              const resumed = yield* readWorkoutDraft({
                patientId,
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
      fc.property(
        fc.string(),
        plannedWorkoutIdentityArb,
        fc.string(),
        (patientId, plannedWorkoutIdentity, unreadable) => {
          const [resumedEntry, keptAfter] = runOnMemory(
            Effect.gen(function* () {
              const store = yield* KeyValueStore.KeyValueStore
              yield* store.set(workoutDraftKeyOf(patientId), unreadable)
              const resumed = yield* readWorkoutDraft({
                patientId,
                plannedWorkoutIdentity,
                now: SOME_TIME,
              })
              const after = yield* keptUnder(patientId)
              return [resumed, after] as const
            }).pipe(Effect.orDie)
          )

          expect(resumedEntry).toEqual(Option.none())
          expect(keptAfter).toEqual(Option.none())
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should read nothing for a draft kept in the shape before sets were kept by request, and remove it', () => {
    // As a draft was kept while its sets were keyed by exercise and its
    // planned workout named by each request and its attempts.
    const keptBefore = JSON.stringify({
      plannedWorkoutIdentity: {
        patientId: 'pat-1',
        trainingPlanDefinitionUrl: 'https://wildflowerhealth.io/fhir/PlanDefinition/plan-1',
        dayLabel: 'A',
        exerciseRequests: [{ id: 'sr-squat', attemptCount: 0 }],
      },
      workoutEntry: {
        enteredSetRepsByExerciseId: { squat: [5, null, null, null, null] },
        start: '2026-09-21T17:30:00.000Z',
      },
    })
    const plannedWorkoutIdentity = plannedWorkoutIdentityOf(
      plannedWorkoutOf(
        startedLifterRecord({
          trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
          startingLoads: StrongLifts5x5.STARTING_LOADS,
        })
      )
    )

    const now = DateTime.unsafeMake('2026-09-21T17:40:00Z')
    const workoutEntry: WorkoutEntry = {
      enteredSetRepsByExerciseRequestId: { 'sr-squat': [Option.some(5)] },
      start: Option.some(DateTime.unsafeMake('2026-09-21T17:30:00Z')),
    }

    const [resumedInTodaysShape, resumedEntry, keptAfter] = runOnMemory(
      Effect.gen(function* () {
        yield* writeWorkoutDraft({ patientId: 'pat-1', plannedWorkoutIdentity, workoutEntry })
        const inTodaysShape = yield* readWorkoutDraft({
          patientId: 'pat-1',
          plannedWorkoutIdentity,
          now,
        })
        const store = yield* KeyValueStore.KeyValueStore
        yield* store.set(workoutDraftKeyOf('pat-1'), keptBefore)
        const resumed = yield* readWorkoutDraft({ patientId: 'pat-1', plannedWorkoutIdentity, now })
        return [inTodaysShape, resumed, yield* keptUnder('pat-1')] as const
      }).pipe(Effect.orDie)
    )

    expect(resumedInTodaysShape).toEqual(Option.some(workoutEntry))
    expect(resumedEntry).toEqual(Option.none())
    expect(keptAfter).toEqual(Option.none())
  })

  it('should leave out sets kept under a key no `ExerciseRequest` id could be', () => {
    const plannedWorkoutIdentity = plannedWorkoutIdentityOf(
      plannedWorkoutOf(
        startedLifterRecord({
          trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
          startingLoads: StrongLifts5x5.STARTING_LOADS,
        })
      )
    )
    const now = DateTime.unsafeMake('2026-09-21T17:40:00Z')
    const keptUnderAnotherKey = JSON.stringify({
      plannedWorkoutIdentity: Schema.encodeSync(PlannedWorkoutIdentity)(plannedWorkoutIdentity),
      workoutEntry: {
        enteredSetRepsByExerciseRequestId: { 'not an id': [5], 'sr-squat': [5] },
        start: '2026-09-21T17:30:00.000Z',
      },
    })

    const resumedEntry = runOnMemory(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore
        yield* store.set(workoutDraftKeyOf('pat-1'), keptUnderAnotherKey)
        return yield* readWorkoutDraft({ patientId: 'pat-1', plannedWorkoutIdentity, now })
      }).pipe(Effect.orDie)
    )

    expect(
      Option.map(resumedEntry, (workoutEntry) =>
        Object.keys(workoutEntry.enteredSetRepsByExerciseRequestId)
      )
    ).toEqual(Option.some(['sr-squat']))
  })

  it('should keep one draft per lifter, and remove only that lifter’s', () => {
    fc.assert(
      fc.property(workoutDraftArb, workoutDraftArb, (workoutDraft, otherLiftersDraft) => {
        fc.pre(workoutDraft.patientId !== otherLiftersDraft.patientId)

        const [resumedEntry, otherLiftersEntry] = runOnMemory(
          Effect.gen(function* () {
            yield* writeWorkoutDraft(workoutDraft)
            yield* writeWorkoutDraft(otherLiftersDraft)
            yield* removeWorkoutDraft(otherLiftersDraft.patientId)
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
            yield* removeWorkoutDraft(workoutDraft.patientId)
            return yield* readWorkoutDraft(atStartOf(workoutDraft))
          }).pipe(Effect.provide(refusingStoreLayer))
        )

        expect(resumedEntry).toEqual(Option.none())
      }),
      { numRuns: numRunsFor({ base: 20 }) }
    )
  })
})

describe('plannedWorkoutIdentityOf', () => {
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

  it('should name the plan, the day and the latest completed workout it follows', () => {
    expect(plannedWorkoutIdentityOf(firstPlannedWorkout('sr'))).toEqual({
      trainingPlanDefinitionUrl: trainingPlanDefinition.url,
      dayLabel: 'A',
      latestCompletedWorkoutProcedureId: Option.none(),
    })
  })

  const enteredAt = DateTime.unsafeMake('2026-09-21T17:30:00Z')

  it('should resume a draft across a weight changed by hand, its sets still under the request each was entered against', () => {
    const lifterRecord = startedLifterRecord({
      trainingPlanDefinition,
      startingLoads: StrongLifts5x5.STARTING_LOADS,
    })
    const plannedWorkoutIdentity = plannedWorkoutIdentityOf(plannedWorkoutOf(lifterRecord))
    const changedPlannedWorkoutIdentity = plannedWorkoutIdentityOf(
      plannedWorkoutOf(afterLoadChange({ lifterRecord, exerciseId: 'squat', value: 60 }))
    )
    const workoutEntry: WorkoutEntry = {
      enteredSetRepsByExerciseRequestId: {
        'sr-squat': [Option.some(5)],
        'sr-bench-press': [Option.some(5)],
      },
      start: Option.some(enteredAt),
    }

    const resumedEntry = runOnMemory(
      Effect.zipRight(
        writeWorkoutDraft({ patientId: 'pat-1', plannedWorkoutIdentity, workoutEntry }),
        readWorkoutDraft({
          patientId: 'pat-1',
          plannedWorkoutIdentity: changedPlannedWorkoutIdentity,
          now: enteredAt,
        })
      )
    )

    expect(isSamePlannedWorkout(plannedWorkoutIdentity, changedPlannedWorkoutIdentity)).toBe(true)
    expect(resumedEntry).toEqual(Option.some(workoutEntry))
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

    const identityA = plannedWorkoutIdentityOf(plannedWorkoutA)
    const identityAAgain = plannedWorkoutIdentityOf(plannedWorkoutAAgain)

    expect(
      plannedWorkoutAAgain.plannedWorkoutExercises.map(({ exerciseRequest }) => exerciseRequest.id)
    ).toEqual(
      plannedWorkoutA.plannedWorkoutExercises.map(({ exerciseRequest }) => exerciseRequest.id)
    )
    expect(identityAAgain).toEqual({
      ...identityA,
      latestCompletedWorkoutProcedureId: Option.some('workout-1'),
    })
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
        setsByExerciseId: PlannedWorkout.untimedSetsOf(setRepsByExerciseId),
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
