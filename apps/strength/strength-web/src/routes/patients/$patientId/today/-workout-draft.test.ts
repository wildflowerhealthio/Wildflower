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
} from '@wildflowerhealthio/strength-react'
import { Arbitrary, DateTime, Duration, Effect, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  isWorkoutDraftChange,
  readWorkoutDraft,
  removePastWorkoutDrafts,
  removeWorkoutDraft,
  WORKOUT_UNDER_WAY_FOR,
  WorkoutDraft,
  workoutDraftKeyOf,
  writeWorkoutDraft,
} from './-workout-draft.ts'

const plannedWorkoutIdentityArb = Arbitrary.make(PlannedWorkoutIdentity)
/**
 * A lifter and their draft as Today keeps one: sets under `ExerciseRequest`
 * ids, and a start, which an entry has once a set is entered, in this century
 * or the next.
 */
const keptDraftArb = fc.record({
  patientId: fc.string(),
  workoutDraft: fc
    .record({
      plannedWorkoutIdentity: plannedWorkoutIdentityArb,
      enteredSetRepsByExerciseRequestId: fc.dictionary(
        fc.stringMatching(/^[A-Za-z0-9\-.]{1,64}$/),
        fc.array(Arbitrary.make(Schema.OptionFromNullOr(Schema.NonNegativeInt)), { maxLength: 8 }),
        { maxKeys: 4 }
      ),
      start: fc
        .date({ min: new Date('2000-01-01'), max: new Date('2100-01-01'), noInvalidDate: true })
        .map((date) => DateTime.unsafeMake(date)),
      millisToLastEntry: fc.nat({ max: Duration.toMillis(WORKOUT_UNDER_WAY_FOR) }),
    })
    .map(
      ({
        plannedWorkoutIdentity,
        enteredSetRepsByExerciseRequestId,
        start,
        millisToLastEntry,
      }): WorkoutDraft => ({
        plannedWorkoutIdentity,
        workoutEntry: { enteredSetRepsByExerciseRequestId, start: Option.some(start) },
        lastEnteredAt: DateTime.add(start, { millis: millisToLastEntry }),
      })
    ),
})
interface KeptDraft {
  readonly patientId: string
  readonly workoutDraft: WorkoutDraft
}
const isSamePlannedWorkout = Schema.equivalence(PlannedWorkoutIdentity)
/** Two reads alike as Effect data, by the schema's equivalence rather than `toEqual` over their own fields. */
const isSameRead = Option.getEquivalence(Schema.equivalence(WorkoutDraft))

/** Any time a read is made at, where the draft read has no start to match. */
const SOME_TIME = DateTime.unsafeMake('2026-09-21T17:30:00Z')

/** `workoutDraft`'s start, `millis` later. */
const afterStartOf = ({ workoutEntry }: WorkoutDraft, millis = 0): DateTime.Utc =>
  DateTime.add(
    Option.getOrElse(workoutEntry.start, () => SOME_TIME),
    { millis }
  )

/** A read of a kept draft's planned workout, for its lifter, at the draft's own start. */
const atStartOf = ({
  patientId,
  workoutDraft,
}: KeptDraft): Parameters<typeof readWorkoutDraft>[0] => ({
  patientId,
  plannedWorkoutIdentity: workoutDraft.plannedWorkoutIdentity,
  now: afterStartOf(workoutDraft),
})

/** A time after a workout's start, on the last instant it is under way and the first it is not among them. */
const millisSinceStartArb = fc.oneof(
  fc.constantFrom(
    0,
    Duration.toMillis(WORKOUT_UNDER_WAY_FOR),
    Duration.toMillis(WORKOUT_UNDER_WAY_FOR) + 1
  ),
  fc.integer({ min: 0, max: 30 * Duration.toMillis(WORKOUT_UNDER_WAY_FOR) })
)
const isUnderWayAfter = (millisSinceStart: number): boolean =>
  millisSinceStart <= Duration.toMillis(WORKOUT_UNDER_WAY_FOR)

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
  it('should read back the draft written for the same planned workout', () => {
    fc.assert(
      fc.property(keptDraftArb, (keptDraft) => {
        const resumed = runOnMemory(
          Effect.zipRight(writeWorkoutDraft(keptDraft), readWorkoutDraft(atStartOf(keptDraft)))
        )

        expect(isSameRead(resumed, Option.some(keptDraft.workoutDraft))).toBe(true)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should resume a draft only for its own planned workout, up to 12 hours after its start, and leave it kept either way', () => {
    fc.assert(
      fc.property(
        keptDraftArb,
        fc.option(plannedWorkoutIdentityArb),
        millisSinceStartArb,
        ({ patientId, workoutDraft }, otherPlannedWorkoutIdentity, millisSinceStart) => {
          const plannedWorkoutIdentity =
            otherPlannedWorkoutIdentity ?? workoutDraft.plannedWorkoutIdentity
          const [keptBefore, resumed, keptAfter] = runOnMemory(
            Effect.gen(function* () {
              yield* writeWorkoutDraft({ patientId, workoutDraft })
              return [
                yield* keptUnder(patientId),
                yield* readWorkoutDraft({
                  patientId,
                  plannedWorkoutIdentity,
                  now: afterStartOf(workoutDraft, millisSinceStart),
                }),
                yield* keptUnder(patientId),
              ] as const
            }).pipe(Effect.orDie)
          )

          expect(Option.isSome(resumed)).toBe(
            isUnderWayAfter(millisSinceStart) &&
              isSamePlannedWorkout(plannedWorkoutIdentity, workoutDraft.plannedWorkoutIdentity)
          )
          expect(Option.isSome(keptBefore)).toBe(true)
          expect(keptAfter).toEqual(keptBefore)
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should let go of a draft made empty or submitted, but not of one kept since for another planned workout', () => {
    fc.assert(
      fc.property(
        keptDraftArb,
        fc.option(plannedWorkoutIdentityArb),
        fc.boolean(),
        ({ patientId, workoutDraft }, otherPlannedWorkoutIdentity, isSubmitted) => {
          const plannedWorkoutIdentity =
            otherPlannedWorkoutIdentity ?? workoutDraft.plannedWorkoutIdentity
          const keptAfter = runOnMemory(
            Effect.gen(function* () {
              yield* writeWorkoutDraft({ patientId, workoutDraft })
              yield* isSubmitted
                ? removeWorkoutDraft({ patientId, plannedWorkoutIdentity })
                : writeWorkoutDraft({
                    patientId,
                    workoutDraft: {
                      ...workoutDraft,
                      plannedWorkoutIdentity,
                      workoutEntry: {
                        enteredSetRepsByExerciseRequestId: {},
                        start: Option.none(),
                      },
                    },
                  })
              return yield* keptUnder(patientId)
            }).pipe(Effect.orDie)
          )

          expect(Option.isNone(keptAfter)).toBe(
            isSamePlannedWorkout(plannedWorkoutIdentity, workoutDraft.plannedWorkoutIdentity)
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should read nothing for an entry that does not decode', () => {
    fc.assert(
      fc.property(
        fc.string(),
        plannedWorkoutIdentityArb,
        fc.string(),
        (patientId, plannedWorkoutIdentity, unreadable) => {
          const resumed = runOnMemory(
            Effect.gen(function* () {
              const store = yield* KeyValueStore.KeyValueStore
              yield* store.set(workoutDraftKeyOf(patientId), unreadable)
              return yield* readWorkoutDraft({ patientId, plannedWorkoutIdentity, now: SOME_TIME })
            }).pipe(Effect.orDie)
          )

          expect(resumed).toEqual(Option.none())
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should read nothing for a draft kept in the shape before sets were kept by request', () => {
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
    const workoutDraft: WorkoutDraft = {
      plannedWorkoutIdentity,
      workoutEntry: {
        enteredSetRepsByExerciseRequestId: { 'sr-squat': [Option.some(5)] },
        start: Option.some(DateTime.unsafeMake('2026-09-21T17:30:00Z')),
      },
      lastEnteredAt: DateTime.unsafeMake('2026-09-21T17:30:00Z'),
    }

    const [resumedInTodaysShape, resumed] = runOnMemory(
      Effect.gen(function* () {
        yield* writeWorkoutDraft({ patientId: 'pat-1', workoutDraft })
        const inTodaysShape = yield* readWorkoutDraft({
          patientId: 'pat-1',
          plannedWorkoutIdentity,
          now,
        })
        const store = yield* KeyValueStore.KeyValueStore
        yield* store.set(workoutDraftKeyOf('pat-1'), keptBefore)
        return [
          inTodaysShape,
          yield* readWorkoutDraft({ patientId: 'pat-1', plannedWorkoutIdentity, now }),
        ] as const
      }).pipe(Effect.orDie)
    )

    expect(resumedInTodaysShape).toEqual(Option.some(workoutDraft))
    expect(resumed).toEqual(Option.none())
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
      lastEnteredAt: '2026-09-21T17:35:00.000Z',
    })

    const resumed = runOnMemory(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore
        yield* store.set(workoutDraftKeyOf('pat-1'), keptUnderAnotherKey)
        return yield* readWorkoutDraft({ patientId: 'pat-1', plannedWorkoutIdentity, now })
      }).pipe(Effect.orDie)
    )

    expect(
      Option.map(resumed, ({ workoutEntry }) =>
        Object.keys(workoutEntry.enteredSetRepsByExerciseRequestId)
      )
    ).toEqual(Option.some(['sr-squat']))
  })

  it('should keep one draft per lifter, and remove only that lifter’s', () => {
    fc.assert(
      fc.property(keptDraftArb, keptDraftArb, (keptDraft, otherLiftersDraft) => {
        fc.pre(keptDraft.patientId !== otherLiftersDraft.patientId)

        const [resumed, otherLiftersResumed] = runOnMemory(
          Effect.gen(function* () {
            yield* writeWorkoutDraft(keptDraft)
            yield* writeWorkoutDraft(otherLiftersDraft)
            yield* removeWorkoutDraft(atStartOf(otherLiftersDraft))
            return [
              yield* readWorkoutDraft(atStartOf(keptDraft)),
              yield* readWorkoutDraft(atStartOf(otherLiftersDraft)),
            ] as const
          })
        )

        expect(isSameRead(resumed, Option.some(keptDraft.workoutDraft))).toBe(true)
        expect(otherLiftersResumed).toEqual(Option.none())
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('should read nothing and fail nothing on a store that refuses every call', () => {
    fc.assert(
      fc.property(keptDraftArb, (keptDraft) => {
        const resumed = Effect.runSync(
          Effect.gen(function* () {
            yield* writeWorkoutDraft(keptDraft)
            yield* removeWorkoutDraft(atStartOf(keptDraft))
            yield* removePastWorkoutDrafts({
              storedKeys: [workoutDraftKeyOf(keptDraft.patientId)],
              now: SOME_TIME,
            })
            return yield* readWorkoutDraft(atStartOf(keptDraft))
          }).pipe(Effect.provide(refusingStoreLayer))
        )

        expect(resumed).toEqual(Option.none())
      }),
      { numRuns: numRunsFor({ base: 20 }) }
    )
  })
})

describe('removePastWorkoutDrafts', () => {
  const NOW = DateTime.unsafeMake('2026-09-21T17:30:00Z')
  /** What is left of `stored` at {@link NOW}, by key. */
  const leftOf = (stored: Readonly<Record<string, string>>): readonly string[] =>
    runOnMemory(
      Effect.gen(function* () {
        const store = yield* KeyValueStore.KeyValueStore
        const storedKeys = Object.keys(stored)
        yield* Effect.forEach(Object.entries(stored), ([key, value]) => store.set(key, value))
        yield* removePastWorkoutDrafts({ storedKeys, now: NOW })
        return yield* Effect.filter(storedKeys, (key) => store.has(key))
      }).pipe(Effect.orDie)
    )
  const encodeWorkoutDraft = Schema.encodeSync(Schema.parseJson(WorkoutDraft))

  it('should remove every lifter’s draft no longer under way, and keep the rest as they are', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(keptDraftArb, millisSinceStartArb), {
          selector: ([{ patientId }]) => patientId,
          maxLength: 6,
        }),
        (keptDrafts) => {
          const stored = Object.fromEntries(
            keptDrafts.map(([{ patientId, workoutDraft }, millisSinceStart]) => [
              workoutDraftKeyOf(patientId),
              encodeWorkoutDraft({
                ...workoutDraft,
                workoutEntry: {
                  ...workoutDraft.workoutEntry,
                  start: Option.some(DateTime.subtract(NOW, { millis: millisSinceStart })),
                },
              }),
            ])
          )

          expect(leftOf(stored).toSorted()).toEqual(
            keptDrafts
              .filter(([, millisSinceStart]) => isUnderWayAfter(millisSinceStart))
              .map(([{ patientId }]) => workoutDraftKeyOf(patientId))
              .toSorted()
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should leave every key that is not a draft’s alone, whatever it holds', () => {
    fc.assert(
      fc.property(
        fc.string().filter((key) => !key.startsWith(workoutDraftKeyOf(''))),
        fc.string(),
        (key, value) => {
          expect(leftOf({ [key]: value, [workoutDraftKeyOf('pat-1')]: value })).toEqual([key])
        }
      ),
      {
        numRuns: numRunsFor({ base: 100 }),
        examples: [
          ['wildflower.strength.workout-draft', '{}'],
          ['wildflower.strength.workout-drafts.pat-1', '{}'],
          ['other.wildflower.strength.workout-draft.pat-1', '{}'],
        ],
      }
    )
  })

  it('should judge a draft kept in another version’s shape by its start alone', () => {
    const inAnotherShape = (start: string): string =>
      JSON.stringify({ sets: 'elsewhere', workoutEntry: { start } })

    expect(
      leftOf({
        [workoutDraftKeyOf('under-way')]: inAnotherShape('2026-09-21T17:00:00.000Z'),
        [workoutDraftKeyOf('past')]: inAnotherShape('2026-09-20T17:00:00.000Z'),
      })
    ).toEqual([workoutDraftKeyOf('under-way')])
  })
})

describe('isWorkoutDraftChange', () => {
  const encodeWorkoutDraft = Schema.encodeSync(Schema.parseJson(WorkoutDraft))
  const removalOf = ({ patientId, workoutDraft }: KeptDraft): StorageEvent =>
    new StorageEvent('storage', {
      key: workoutDraftKeyOf(patientId),
      oldValue: encodeWorkoutDraft(workoutDraft),
      newValue: null,
    })

  it('should be a change to the workout shown when its draft under way is kept or removed', () => {
    fc.assert(
      fc.property(
        keptDraftArb,
        fc.option(plannedWorkoutIdentityArb),
        millisSinceStartArb,
        fc.boolean(),
        (keptDraft, otherPlannedWorkoutIdentity, millisSinceStart, isRemoval) => {
          const { patientId, workoutDraft } = keptDraft
          const plannedWorkoutIdentity =
            otherPlannedWorkoutIdentity ?? workoutDraft.plannedWorkoutIdentity
          const event = isRemoval
            ? removalOf(keptDraft)
            : new StorageEvent('storage', {
                key: workoutDraftKeyOf(patientId),
                oldValue: null,
                newValue: encodeWorkoutDraft(workoutDraft),
              })

          expect(
            isWorkoutDraftChange({
              event,
              patientId,
              plannedWorkoutIdentity,
              now: afterStartOf(workoutDraft, millisSinceStart),
            })
          ).toBe(
            isUnderWayAfter(millisSinceStart) &&
              isSamePlannedWorkout(plannedWorkoutIdentity, workoutDraft.plannedWorkoutIdentity)
          )
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should not be one for another lifter’s draft, or for another planned workout’s written over it', () => {
    fc.assert(
      fc.property(keptDraftArb, keptDraftArb, (shown, other) => {
        fc.pre(
          shown.patientId !== other.patientId &&
            !isSamePlannedWorkout(
              shown.workoutDraft.plannedWorkoutIdentity,
              other.workoutDraft.plannedWorkoutIdentity
            )
        )
        const writtenOver = new StorageEvent('storage', {
          key: workoutDraftKeyOf(shown.patientId),
          oldValue: encodeWorkoutDraft(shown.workoutDraft),
          newValue: encodeWorkoutDraft(other.workoutDraft),
        })
        const otherLifters = removalOf({ ...shown, patientId: other.patientId })

        expect(
          [removalOf(shown), otherLifters, writtenOver].map((event) =>
            isWorkoutDraftChange({ event, ...atStartOf(shown) })
          )
        ).toEqual([true, false, false])
      }),
      { numRuns: numRunsFor({ base: 50 }) }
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
    const workoutDraft: WorkoutDraft = {
      plannedWorkoutIdentity,
      workoutEntry: {
        enteredSetRepsByExerciseRequestId: {
          'sr-squat': [Option.some(5)],
          'sr-bench-press': [Option.some(5)],
        },
        start: Option.some(enteredAt),
      },
      lastEnteredAt: enteredAt,
    }

    const resumed = runOnMemory(
      Effect.zipRight(
        writeWorkoutDraft({ patientId: 'pat-1', workoutDraft }),
        readWorkoutDraft({
          patientId: 'pat-1',
          plannedWorkoutIdentity: changedPlannedWorkoutIdentity,
          now: enteredAt,
        })
      )
    )

    expect(isSamePlannedWorkout(plannedWorkoutIdentity, changedPlannedWorkoutIdentity)).toBe(true)
    expect(resumed).toEqual(Option.some(workoutDraft))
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
