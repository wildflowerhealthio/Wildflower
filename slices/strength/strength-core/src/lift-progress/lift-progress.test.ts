import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as ExerciseRequest from '../exercise-request/exercise-request.ts'
import * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'
import * as ExerciseConcept from '../exercise/exercise-concept.ts'
import * as Load from '../load/load.ts'
import * as StrongLifts5x5 from '../plans/strong-lifts.ts'
import {
  afterTrainingPlanDefinitionChange,
  afterWorkout,
  exerciseSetObservationAt,
  inOneWorkout,
  type LifterRecord,
  made,
  plannedWorkoutOf,
  someOrFail,
  squatInKilograms,
  startedLifterRecord,
  submittedSetsOf,
  withSubmitted,
} from '../test-helpers.ts'
import * as TrainingPlanDefinition from '../training-plan-definition/training-plan-definition.ts'
import * as WorkoutProcedure from '../workout-procedure/workout-procedure.ts'
import * as LiftProgress from './lift-progress.ts'

describe('LiftProgress.forEachLift', () => {
  it('should place one point per completed workout that attempted a lift, in start order, at the load it was judged against', () => {
    fc.assert(
      fc.property(workoutOutcomesArb, (workoutOutcomes) => {
        const { lifterRecord, expectedAttempts } = performed(workoutOutcomes)

        const liftProgresses = LiftProgress.forEachLift({
          workoutProcedures: Arr.reverse(lifterRecord.workoutProcedures),
          exerciseSetObservations: Arr.reverse(lifterRecord.exerciseSetObservations),
          exerciseRequests: Arr.reverse(lifterRecord.exerciseRequests),
        })

        const expectedExerciseIds = Arr.dedupe(expectedAttempts.map(({ exerciseId }) => exerciseId))
        expect(
          liftProgresses.map(({ exercise, judgedAttempts }) => [
            ExerciseConcept.idOf(exercise),
            judgedAttempts.map(attemptSummaryOf),
          ])
        ).toEqual(
          expectedExerciseIds.map((exerciseId) => [
            exerciseId,
            expectedAttempts
              .filter((expected) => expected.exerciseId === exerciseId)
              .map(({ attemptSummary }) => attemptSummary),
          ])
        )
      }),
      { numRuns: numRunsFor({ base: 15 }) }
    )
  })

  it('should leave out sets whose ExerciseRequest is not passed, having no load to place them at', () => {
    const lifterRecord = afterWorkout({
      lifterRecord: strongLifts,
      setRepsByExerciseId: { squat: [5, 5, 5, 5, 5] },
    })

    expect(LiftProgress.forEachLift({ ...lifterRecord, exerciseRequests: [] })).toEqual([])
  })

  it('should make one attempt of a workout that names its ExerciseRequest twice', () => {
    // Two failed workouts hold the squat's one request, so the merged workout is based on it twice.
    const lifterRecord = inOneWorkout(afterWorkouts(strongLifts, 2, [4]))

    expect(squatProgressOf(lifterRecord).judgedAttempts.map(attemptSummaryOf)).toEqual([
      { workoutId: 'workout-0', load: [45, '[lb_av]'], setReps: [4, 4], met: false },
    ])
  })

  it('should keep both attempts of a workout that carried out two ExerciseRequests of one lift, each at its own load', () => {
    // Another app's one workout: the squat's sets at 45 lb, met, and at 50 lb, failed.
    const lifterRecord = inOneWorkout(
      afterWorkouts(afterWorkouts(strongLifts, 1), 1, [5, 5, 5, 5, 4])
    )

    const { judgedAttempts } = squatProgressOf(lifterRecord)

    expect(judgedAttempts.map(attemptSummaryOf)).toEqual([
      { workoutId: 'workout-0', load: [45, '[lb_av]'], setReps: [5, 5, 5, 5, 5], met: true },
      { workoutId: 'workout-0', load: [50, '[lb_av]'], setReps: [5, 5, 5, 5, 4], met: false },
    ])
    expect(new Set(judgedAttempts.map(LiftProgress.attemptIdOf)).size).toBe(2)
  })
})

describe('LiftProgress.workoutProceduresLeftOut', () => {
  it('should be each completed workout with a set whose ExerciseRequest is not passed, once, and no other', () => {
    fc.assert(
      fc.property(workoutOutcomesArb, fc.func(fc.boolean()), (workoutOutcomes, isReturned) => {
        const { lifterRecord } = performed(workoutOutcomes)
        // One more workout, under way, with a set against a request never returned.
        const latest = someOrFail(Arr.last(lifterRecord.workoutProcedures))
        const underWay = {
          ...latest,
          id: 'under-way',
          status: 'in-progress' as const,
          performedPeriod: { ...latest.performedPeriod, end: null },
        }
        const setUnderWay = exerciseSetObservationAt({
          exerciseRequest: {
            ...someOrFail(Arr.head(lifterRecord.exerciseRequests)),
            id: 'sr-gone',
          },
          workoutProcedure: underWay,
          start: WorkoutProcedure.startOf(underWay),
          reps: 5,
        })
        const exerciseRequests = lifterRecord.exerciseRequests.filter(({ id }) => isReturned(id))
        const returnedIds = exerciseRequests.map(({ id }) => id)

        const leftOut = LiftProgress.workoutProceduresLeftOut({
          exerciseRequests,
          workoutProcedures: [...lifterRecord.workoutProcedures, underWay],
          exerciseSetObservations: [...lifterRecord.exerciseSetObservations, setUnderWay],
        })

        expect(leftOut.map(({ id }) => id)).toEqual(
          lifterRecord.workoutProcedures
            .map(({ id }) => id)
            .filter((workoutId) =>
              lifterRecord.exerciseSetObservations.some(
                (set) =>
                  ExerciseSetObservation.procedureIdOf(set) === workoutId &&
                  !returnedIds.includes(ExerciseSetObservation.serviceRequestIdOf(set))
              )
            )
        )
      }),
      { numRuns: numRunsFor({ base: 15 }) }
    )
  })
})

describe('LiftProgress.unitRunsOf', () => {
  it('should start a run at every change of unit, in time order, never converting a load', () => {
    // Squat in kg, then StrongLifts in lb, then back to kg.
    const inKilograms = afterWorkouts(
      startedLifterRecord({
        trainingPlanDefinition: squatInKilograms,
        startingLoads: { squat: made(Load.make({ value: 40, unit: 'kg' })) },
      }),
      2
    )
    const inPounds = afterWorkouts(
      afterTrainingPlanDefinitionChange({
        lifterRecord: inKilograms,
        trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
        startingLoads: StrongLifts5x5.STARTING_LOADS,
      }),
      2
    )
    const backInKilograms = afterWorkouts(
      afterTrainingPlanDefinitionChange({
        lifterRecord: inPounds,
        trainingPlanDefinition: squatInKilograms,
        startingLoads: { squat: made(Load.make({ value: 45, unit: 'kg' })) },
      }),
      1
    )

    expect(
      LiftProgress.unitRunsOf(squatProgressOf(backInKilograms)).map((unitRun) =>
        unitRun.map((judgedAttempt) => attemptSummaryOf(judgedAttempt).load)
      )
    ).toEqual([
      [
        [40, 'kg'],
        [42.5, 'kg'],
      ],
      [
        [45, '[lb_av]'],
        [50, '[lb_av]'],
      ],
      [[45, 'kg']],
    ])
  })
})

describe('LiftProgress.peakOf', () => {
  it('should be the earliest attempt at the heaviest load of a run', () => {
    // Squat met five times (45 → 65 lb), failed three times at 70, deloaded to 60 and met.
    const lifterRecord = afterWorkouts(
      afterWorkouts(afterWorkouts(strongLifts, 5), 3, [5, 5, 5, 4, 3]),
      1
    )

    expect(
      attemptSummaryOf(
        LiftProgress.peakOf(
          Arr.headNonEmpty(LiftProgress.unitRunsOf(squatProgressOf(lifterRecord)))
        )
      )
    ).toEqual({
      workoutId: 'workout-5',
      load: [70, '[lb_av]'],
      setReps: [5, 5, 5, 4, 3],
      met: false,
    })
  })
})

describe('LiftProgress.notCleanSetNumbersOf', () => {
  it('should be the number of each set of an attempt that was not clean, from 1, in set order', () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }), (cleanBySet) => {
        const lifterRecord = withSubmitted({
          lifterRecord: strongLifts,
          submitted: submittedSetsOf({
            lifterRecord: strongLifts,
            setsByExerciseId: {
              squat: cleanBySet.map((isClean) => ({ reps: 5, isClean, span: Option.none() })),
            },
          }),
        })

        expect(
          LiftProgress.notCleanSetNumbersOf(
            Arr.headNonEmpty(squatProgressOf(lifterRecord).judgedAttempts)
          )
        ).toEqual(cleanBySet.flatMap((isClean, setIndex) => (isClean ? [] : [setIndex + 1])))
      }),
      { numRuns: numRunsFor({ base: 30 }) }
    )
  })
})

// Helpers

const strongLifts = startedLifterRecord({
  trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
  startingLoads: StrongLifts5x5.STARTING_LOADS,
})

/** How a lift went in one workout. */
type Outcome = 'skipped' | 'met' | 'failed'

/** Per workout, the outcome of each of its day's three StrongLifts exercises, in order. */
const workoutOutcomesArb: fc.Arbitrary<readonly (readonly Outcome[])[]> = fc.array(
  fc.array(fc.constantFrom<Outcome>('skipped', 'met', 'failed'), { minLength: 3, maxLength: 3 }),
  { minLength: 1, maxLength: 6 }
)

/** An attempt as the tests compare it. */
interface AttemptSummary {
  readonly workoutId: string
  readonly load: readonly [number, Load.Unit]
  readonly setReps: readonly number[]
  readonly met: boolean
}

/** An attempt read as the tests compare it. */
const attemptSummaryOf = (judgedAttempt: LiftProgress.JudgedAttempt): AttemptSummary => ({
  workoutId: LiftProgress.workoutProcedureOf(judgedAttempt).id,
  load: [
    Load.valueOf(LiftProgress.loadOf(judgedAttempt)),
    Load.unitOf(LiftProgress.loadOf(judgedAttempt)),
  ],
  setReps: LiftProgress.setRepsOf(judgedAttempt),
  met: LiftProgress.isMet(judgedAttempt),
})

/** The squat's progress in a lifter's record; the squat must have been attempted. */
const squatProgressOf = (lifterRecord: LifterRecord): LiftProgress.Type =>
  Arr.findFirst(
    LiftProgress.forEachLift(lifterRecord),
    ({ exercise }) => ExerciseConcept.idOf(exercise) === 'squat'
  ).pipe(Option.getOrThrow)

/** The reps of an outcome for an exercise asked `sets`×`reps`; `None` when skipped. */
const setRepsFor = (
  outcome: Outcome,
  { sets, reps }: { readonly sets: number; readonly reps: number }
): Option.Option<readonly number[]> => {
  if (outcome === 'skipped') return Option.none()
  const metReps = Arr.replicate(reps, sets)
  return Option.some(outcome === 'met' ? metReps : [...metReps.slice(0, -1), reps - 1])
}

/** A lifter's record and every attempt it holds, by exercise id. */
interface Performed {
  readonly lifterRecord: LifterRecord
  readonly expectedAttempts: readonly {
    readonly exerciseId: string
    readonly attemptSummary: AttemptSummary
  }[]
}

/**
 * The StrongLifts lifter after one workout per entry of `workoutOutcomes`,
 * and, independently of the reading under test, each attempt the workouts
 * made: at the load of the `ExerciseRequest` the workout due carried out.
 */
const performed = (workoutOutcomes: readonly (readonly Outcome[])[]): Performed =>
  workoutOutcomes.reduce<Performed>(
    ({ lifterRecord, expectedAttempts }, outcomes) => {
      const workoutId = `workout-${lifterRecord.workoutProcedures.length}`
      const attempts = plannedWorkoutOf(lifterRecord).plannedWorkoutExercises.flatMap(
        ({ trainingPlanDefinitionExercise, exerciseRequest }, index) =>
          setRepsFor(outcomes[index] ?? 'skipped', {
            sets: ExerciseRequest.setsOf(exerciseRequest),
            reps: ExerciseRequest.repsOf(exerciseRequest),
          }).pipe(
            Option.map((setReps): Performed['expectedAttempts'][number] => ({
              exerciseId: TrainingPlanDefinition.Exercise.exerciseIdOf(
                trainingPlanDefinitionExercise
              ),
              attemptSummary: {
                workoutId,
                load: [
                  Load.valueOf(ExerciseRequest.loadOf(exerciseRequest)),
                  Load.unitOf(ExerciseRequest.loadOf(exerciseRequest)),
                ],
                setReps,
                met: outcomes[index] === 'met',
              },
            })),
            Arr.fromOption
          )
      )
      return {
        lifterRecord: afterWorkout({
          lifterRecord,
          setRepsByExerciseId: Object.fromEntries(
            attempts.map(({ exerciseId, attemptSummary }) => [exerciseId, attemptSummary.setReps])
          ),
        }),
        expectedAttempts: [...expectedAttempts, ...attempts],
      }
    },
    { lifterRecord: strongLifts, expectedAttempts: [] }
  )

/** The lifter after `count` workouts, the squat logged at `squatReps` each time and nothing else. */
const afterWorkouts = (
  lifterRecord: LifterRecord,
  count: number,
  squatReps: readonly number[] = [5, 5, 5, 5, 5]
): LifterRecord =>
  Arr.makeBy(count, () => squatReps).reduce(
    (record, reps) => afterWorkout({ lifterRecord: record, setRepsByExerciseId: { squat: reps } }),
    lifterRecord
  )
