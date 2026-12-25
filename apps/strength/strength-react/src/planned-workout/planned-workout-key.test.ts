import { StrongLifts5x5, type PlannedWorkout } from '@wildflowerhealthio/strength-core'
import {
  afterLoadChange,
  afterWorkout,
  plannedWorkoutOf,
  startedLifterRecord,
} from '@wildflowerhealthio/strength-core/test-helpers'
import { describe, expect, it } from 'vite-plus/test'

import { plannedWorkoutKeyOf } from './planned-workout-key.ts'

const strongLifts = startedLifterRecord({
  trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('plan-1'),
  startingLoads: StrongLifts5x5.STARTING_LOADS,
})

describe('plannedWorkoutKeyOf', () => {
  it('should name the plan, the day and the latest completed workout it follows', () => {
    const { url } = strongLifts.trainingPlanDefinition
    const keysAfter = [
      strongLifts,
      afterWorkout({ lifterRecord: strongLifts, setRepsByExerciseId: { squat: [4] } }),
    ].map((lifterRecord): unknown =>
      JSON.parse(plannedWorkoutKeyOf(plannedWorkoutOf(lifterRecord)))
    )

    expect(keysAfter).toEqual([
      [url, 'A', null],
      [url, 'B', 'workout-0'],
    ])
  })

  it('should stay the same across a weight changed by hand', () => {
    const squatChanged = afterLoadChange({
      lifterRecord: strongLifts,
      exerciseId: 'squat',
      value: 60,
    })

    expect(plannedWorkoutKeyOf(plannedWorkoutOf(squatChanged))).toBe(
      plannedWorkoutKeyOf(plannedWorkoutOf(strongLifts))
    )
  })

  it('should differ once a workout at the same loads is logged', () => {
    // Workout A missed at every lift holds every load, and workout B with no
    // set entered holds its own: workout A comes round again on the same requests.
    const missed = [4]
    const afterAAndB = afterWorkout({
      lifterRecord: afterWorkout({
        lifterRecord: strongLifts,
        setRepsByExerciseId: { squat: missed, 'bench-press': missed, 'barbell-row': missed },
      }),
      setRepsByExerciseId: {},
    })
    const firstA = plannedWorkoutOf(strongLifts)
    const secondA = plannedWorkoutOf(afterAAndB)

    expect(requestIdsOf(secondA)).toEqual(requestIdsOf(firstA))
    expect(plannedWorkoutKeyOf(secondA)).not.toBe(plannedWorkoutKeyOf(firstA))
  })
})

/** The ids of the `ExerciseRequest`s a planned workout works at, in the day's order. */
const requestIdsOf = (plannedWorkout: PlannedWorkout.Type): readonly string[] =>
  plannedWorkout.plannedWorkoutExercises.map(({ exerciseRequest }) => exerciseRequest.id)
