import { KeyValueStore, type Error as PlatformError } from '@effect/platform'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  ExerciseRequest,
  PlannedWorkout,
  StrongLifts5x5,
} from '@wildflowerhealthio/strength-core-js'
import { AUTHORED_ON, made, SUBJECT } from '@wildflowerhealthio/strength-core-js/test-helpers'
import { Arbitrary, Effect, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  makePlannedWorkoutIdentity,
  PlannedWorkoutIdentity,
  readWorkoutDraft,
  removeWorkoutDraft,
  WorkoutDraft,
  workoutDraftKeyOf,
  writeWorkoutDraft,
} from './-workout-draft.ts'

const workoutDraftArb = Arbitrary.make(WorkoutDraft)
const plannedWorkoutIdentityArb = Arbitrary.make(PlannedWorkoutIdentity)
const isSamePlannedWorkout = Schema.equivalence(PlannedWorkoutIdentity)
/** Two entries alike as Effect data, by the schema's equivalence rather than `toEqual` over their own fields. */
const isSameWorkoutEntry = Schema.equivalence(WorkoutDraft.fields.workoutEntry)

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
            readWorkoutDraft(workoutDraft.plannedWorkoutIdentity)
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
              const resumed = yield* readWorkoutDraft(plannedWorkoutIdentityDue)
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
            const resumed = yield* readWorkoutDraft(plannedWorkoutIdentity)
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
              yield* readWorkoutDraft(workoutDraft.plannedWorkoutIdentity),
              yield* readWorkoutDraft(otherLiftersDraft.plannedWorkoutIdentity),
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
            return yield* readWorkoutDraft(workoutDraft.plannedWorkoutIdentity)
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
  /** Workout A for a lifter just started, each request minted as `<prefix>-<exercise id>`. */
  const firstPlannedWorkout = (serviceRequestIdPrefix: string): PlannedWorkout.Type =>
    made(
      PlannedWorkout.make({
        trainingPlanDefinition,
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
    )

  it('should name the lifter, the plan, the day and each exercise’s active request', () => {
    expect(
      makePlannedWorkoutIdentity({ patientId: 'pat-1', plannedWorkout: firstPlannedWorkout('sr') })
    ).toEqual({
      patientId: 'pat-1',
      trainingPlanDefinitionUrl: trainingPlanDefinition.url,
      dayLabel: 'A',
      exerciseRequestIds: ['sr-squat', 'sr-bench-press', 'sr-barbell-row'],
    })
  })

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
      start: Option.none(),
    }

    const [resumedForSame, resumedForRestarted] = runOnMemory(
      Effect.gen(function* () {
        yield* writeWorkoutDraft({ plannedWorkoutIdentity, workoutEntry })
        const forSame = yield* readWorkoutDraft(plannedWorkoutIdentity)
        const forRestarted = yield* readWorkoutDraft(restartedPlannedWorkoutIdentity)
        return [forSame, forRestarted] as const
      })
    )

    expect(resumedForSame).toEqual(Option.some(workoutEntry))
    expect(resumedForRestarted).toEqual(Option.none())
  })
})
