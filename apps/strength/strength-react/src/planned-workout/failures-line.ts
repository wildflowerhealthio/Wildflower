import { PlannedWorkout } from '@wildflowerhealthio/strength-core'

/**
 * The line under an exercise that has failed at its load: "Failure N of M
 * before a deload", or — once N reaches M while a deload can still lower the
 * load, as after an edit lowered M (`PlannedWorkout.isDeloadDue`) — that the
 * next failed workout deloads.
 */
const failuresLineOf = (plannedWorkoutExercise: PlannedWorkout.Exercise): string => {
  const consecutiveFailures = PlannedWorkout.consecutiveFailuresOf(plannedWorkoutExercise)
  const failuresCounted = `${consecutiveFailures} ${consecutiveFailures === 1 ? 'failure' : 'failures'}`
  return PlannedWorkout.isDeloadDue(plannedWorkoutExercise)
    ? `${failuresCounted} in a row: the next failed workout deloads`
    : `Failure ${consecutiveFailures} of ${PlannedWorkout.failuresBeforeDeloadOf(plannedWorkoutExercise)} before a deload`
}

export { failuresLineOf }
