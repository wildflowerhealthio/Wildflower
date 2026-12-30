import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import * as BarLoading from '../bar-loading/bar-loading.ts'
import * as ExerciseConcept from '../exercise/exercise-concept.ts'
import * as Load from '../load/load.ts'
import type * as PlannedWorkout from '../planned-workout/planned-workout.ts'
import * as StrongLifts5x5 from '../plans/strong-lifts.ts'
import { exerciseRequestAt, loadUnitArb, made } from '../test-helpers.ts'
import * as TrainingPlanDefinition from '../training-plan-definition/training-plan-definition.ts'
import * as BarbellLift from './barbell-lift.ts'

const RUNS = numRunsFor({ base: 100 })

/** An exercise a lifter named, which the code knows nothing of. */
const NAMED_BY_LIFTER = made(ExerciseConcept.make({ id: 'front-squat', name: 'Front Squat' }))

/** `exerciseConcept` planned at `load` in `unit`, under a rule whose minimum load is `minimumLoad`. */
const plannedAt = ({
  exerciseConcept,
  unit,
  minimumLoad,
  load,
}: {
  readonly exerciseConcept: ExerciseConcept.Type
  readonly unit: Load.Unit
  readonly minimumLoad: number
  readonly load: number
}): PlannedWorkout.Exercise => {
  const trainingPlanDefinitionExercise = made(
    TrainingPlanDefinition.Exercise.make({
      exerciseConcept,
      sets: 5,
      reps: 5,
      progressionRule: made(
        TrainingPlanDefinition.ProgressionRule.make({
          unit,
          increment: 5,
          failuresBeforeDeload: 3,
          deloadFraction: 0.1,
          minimumLoad,
          loadStep: 1,
        })
      ),
    })
  )
  return {
    trainingPlanDefinitionExercise,
    exerciseRequest: exerciseRequestAt(trainingPlanDefinitionExercise, load),
    attempts: [],
  }
}

/** Each warm-up set as a lifter reads it: its load, its reps and its weight a side. */
const warmUpOf = (
  plannedWorkoutExercise: PlannedWorkout.Exercise
): readonly (readonly [number, number, BarLoading.Type])[] =>
  BarbellLift.warmUpSetsOf(plannedWorkoutExercise).map(({ load, reps, barLoading }) => [
    Load.valueOf(load),
    reps,
    barLoading,
  ])

const EMPTY_BAR = { _tag: 'BarOnly' }
const aSide = (weight: number): object => ({ _tag: 'WeightPerSide', weight })

describe('BarbellLift', () => {
  describe('barLoadingOf', () => {
    it('should load the common bar of the unit for every StrongLifts lift, whatever its minimum load', () => {
      fc.assert(
        fc.property(
          fc.constantFrom(...Object.values(StrongLifts5x5.EXERCISES)),
          loadUnitArb,
          fc.constantFrom(0, 15, 45),
          fc.integer({ min: 90, max: 1200 }).map((halves) => halves / 2),
          (exerciseConcept, unit, minimumLoad, load) => {
            expect(
              BarbellLift.barLoadingOf(plannedAt({ exerciseConcept, unit, minimumLoad, load }))
            ).toEqual(
              Option.some(
                made(
                  BarLoading.make({
                    bar: BarLoading.COMMON_BAR[unit],
                    load: made(Load.make({ value: load, unit })),
                  })
                )
              )
            )
          }
        ),
        { numRuns: RUNS }
      )
    })

    it.each([
      { unit: '[lb_av]', minimumLoad: 0, isLoaded: false },
      { unit: '[lb_av]', minimumLoad: 44, isLoaded: false },
      { unit: '[lb_av]', minimumLoad: 45, isLoaded: true },
      { unit: '[lb_av]', minimumLoad: 65, isLoaded: true },
      { unit: 'kg', minimumLoad: 19, isLoaded: false },
      { unit: 'kg', minimumLoad: 20, isLoaded: true },
    ] as const)(
      'should take an exercise a lifter named for a barbell lift only when its load never goes below the bar: $minimumLoad $unit',
      ({ unit, minimumLoad, isLoaded }) => {
        expect(
          Option.isSome(
            BarbellLift.barLoadingOf(
              plannedAt({ exerciseConcept: NAMED_BY_LIFTER, unit, minimumLoad, load: 100 })
            )
          )
        ).toBe(isLoaded)
      }
    )
  })

  describe('warmUpSetsOf', () => {
    it('should give each set its load, reps and weight a side, for loads a lifter can check by eye', () => {
      const squatAt = (
        unit: Load.Unit,
        minimumLoad: number,
        load: number
      ): ReturnType<typeof warmUpOf> =>
        warmUpOf(
          plannedAt({ exerciseConcept: StrongLifts5x5.EXERCISES.squat, unit, minimumLoad, load })
        )
      expect([squatAt('[lb_av]', 45, 225), squatAt('kg', 20, 100)]).toEqual([
        [
          [45, 5, EMPTY_BAR],
          [45, 5, EMPTY_BAR],
          [115, 5, aSide(35)],
          [150, 3, aSide(52.5)],
          [185, 2, aSide(70)],
        ],
        [
          [20, 5, EMPTY_BAR],
          [20, 5, EMPTY_BAR],
          [50, 5, aSide(15)],
          [67.5, 3, aSide(23.75)],
          [82.5, 2, aSide(31.25)],
        ],
      ])
    })

    it('should ask only for loads over the bar by whole steps of 5 lb or 2.5 kg, even under a rule of finer steps', () => {
      const stepOf: Readonly<Record<Load.Unit, number>> = { '[lb_av]': 5, kg: 2.5 }
      fc.assert(
        fc.property(
          loadUnitArb,
          fc.integer({ min: 0, max: 4000 }).map((quarters) => quarters / 4),
          (unit, load) => {
            const warmUpSets = BarbellLift.warmUpSetsOf(
              plannedAt({
                exerciseConcept: StrongLifts5x5.EXERCISES['bench-press'],
                unit,
                minimumLoad: 0,
                load,
              })
            )
            expect(
              warmUpSets.filter(
                ({ barLoading }) =>
                  barLoading._tag === 'LoadBelowBar' ||
                  (barLoading._tag === 'WeightPerSide' &&
                    !Number.isInteger((2 * barLoading.weight) / stepOf[unit]))
              )
            ).toEqual([])
          }
        ),
        { numRuns: RUNS }
      )
    })

    it('should offer none near the bar, for a lift from the floor, or for an exercise a lifter named', () => {
      const warmUpAt = (
        exerciseConcept: ExerciseConcept.Type,
        load: number
      ): ReturnType<typeof warmUpOf> =>
        warmUpOf(plannedAt({ exerciseConcept, unit: '[lb_av]', minimumLoad: 45, load }))
      const { 'barbell-row': barbellRow, deadlift, squat } = StrongLifts5x5.EXERCISES
      expect(warmUpAt(squat, 225)).toHaveLength(5)
      expect([
        warmUpAt(squat, 45),
        warmUpAt(squat, 50),
        warmUpAt(deadlift, 225),
        warmUpAt(barbellRow, 225),
        warmUpAt(NAMED_BY_LIFTER, 225),
      ]).toEqual([[], [], [], [], []])
    })

    it('should tell the deadlift by its code, not its name', () => {
      const renamed = made(ExerciseConcept.make({ id: 'deadlift', name: 'Squat' }))
      expect(
        warmUpOf(
          plannedAt({ exerciseConcept: renamed, unit: '[lb_av]', minimumLoad: 45, load: 225 })
        )
      ).toEqual([])
    })
  })
})
