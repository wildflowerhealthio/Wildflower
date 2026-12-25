import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  ExerciseConcept,
  ExerciseRequest,
  Load,
  StrongLifts5x5,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core-js'
import { made } from '@wildflowerhealthio/strength-core-js/test-helpers'
import { Array as Arr, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  afterTrainingPlanDefinitionChange,
  afterWorkout,
  type LifterRecord,
  plannedWorkoutOf,
  squatInKilograms,
  startedLifterRecord,
} from '../strength.test-helpers.ts'
import {
  isMet,
  type LiftAttempt,
  liftProgressesOf,
  loadOf,
  peakBetweenOf,
  setRepsOf,
  unitRunsOf,
} from './lift-progress.ts'
import { gridLoadValuesOf } from './load-scale.ts'

describe('liftProgressesOf', () => {
  it('should place one point per completed workout that attempted a lift, in start order, at the load it was judged against', () => {
    fc.assert(
      fc.property(workoutOutcomesArb, (workoutOutcomes) => {
        const { lifterRecord, expectedAttempts } = performed(workoutOutcomes)

        const liftProgresses = liftProgressesOf({
          workoutProcedures: Arr.reverse(lifterRecord.workoutProcedures),
          exerciseSetObservations: Arr.reverse(lifterRecord.exerciseSetObservations),
          exerciseRequests: Arr.reverse(lifterRecord.exerciseRequests),
        })

        const expectedExerciseIds = Arr.dedupe(expectedAttempts.map(({ exerciseId }) => exerciseId))
        expect(
          liftProgresses.map(({ exercise, liftAttempts }) => [
            ExerciseConcept.idOf(exercise),
            liftAttempts.map(attemptSummaryOf),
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

    expect(liftProgressesOf({ ...lifterRecord, exerciseRequests: [] })).toEqual([])
  })
})

describe('unitRunsOf', () => {
  it('should split a lift where its unit changes, never converting a load', () => {
    const inKilograms = afterWorkouts(
      startedLifterRecord({
        trainingPlanDefinition: squatInKilograms,
        startingLoads: { squat: made(Load.make({ value: 40, unit: 'kg' })) },
      }),
      2
    )
    const lifterRecord = afterWorkouts(
      afterTrainingPlanDefinitionChange({
        lifterRecord: inKilograms,
        trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
        startingLoads: StrongLifts5x5.STARTING_LOADS,
      }),
      2
    )

    const squat = Arr.findFirst(
      liftProgressesOf(lifterRecord),
      ({ exercise }) => ExerciseConcept.idOf(exercise) === 'squat'
    ).pipe(Option.getOrThrow)

    expect(
      unitRunsOf(squat.liftAttempts).map((unitRun) =>
        unitRun.map((liftAttempt) => attemptSummaryOf(liftAttempt).load)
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
    ])
  })
})

describe('peakBetweenOf', () => {
  it('should name the heaviest attempt only when it is heavier than the first and the latest', () => {
    // Squat met five times (45 → 65 lb), then failed three times at 70 and deloaded to 60.
    const lifterRecord = afterWorkouts(strongLifts, 5, [5, 5, 5, 5, 5])
    const deloaded = afterWorkouts(afterWorkouts(lifterRecord, 3, [5, 5, 5, 4, 3]), 1)
    const squatAttemptsOf = (record: LifterRecord): Arr.NonEmptyReadonlyArray<LiftAttempt> =>
      Arr.findFirst(
        liftProgressesOf(record),
        ({ exercise }) => ExerciseConcept.idOf(exercise) === 'squat'
      ).pipe(Option.getOrThrow).liftAttempts

    expect(
      Option.map(peakBetweenOf(squatAttemptsOf(deloaded)), (peak) => attemptSummaryOf(peak))
    ).toEqual(
      Option.some({
        workoutId: 'workout-5',
        load: [70, '[lb_av]'],
        setReps: [5, 5, 5, 4, 3],
        met: false,
      })
    )
    expect(peakBetweenOf(squatAttemptsOf(lifterRecord))).toEqual(Option.none())
  })
})

describe('gridLoadValuesOf', () => {
  it('should step evenly from 0 to the first value at or above the heaviest load, in at most five steps', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1000, noNaN: true }), (heaviest) => {
        const gridLoadValues = gridLoadValuesOf(heaviest)
        const step = gridLoadValues[1] ?? 0

        expect(gridLoadValues[0]).toBe(0)
        expect(gridLoadValues.length).toBeGreaterThanOrEqual(2)
        expect(gridLoadValues.length).toBeLessThanOrEqual(6)
        expect(Arr.lastNonEmpty(gridLoadValues)).toBeGreaterThanOrEqual(heaviest)
        expect(Arr.lastNonEmpty(gridLoadValues) - step).toBeLessThan(Math.max(heaviest, step / 2))
        gridLoadValues.forEach((loadValue, index) => {
          expect(loadValue).toBeCloseTo(index * step)
        })
      })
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
const attemptSummaryOf = (liftAttempt: LiftAttempt): AttemptSummary => ({
  workoutId: liftAttempt.attempt.workoutProcedure.id,
  load: [Load.valueOf(loadOf(liftAttempt)), Load.unitOf(loadOf(liftAttempt))],
  setReps: setRepsOf(liftAttempt),
  met: isMet(liftAttempt),
})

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
