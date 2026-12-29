import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import { PlannedWorkout } from '@wildflowerhealthio/strength-core'
import { Match } from 'effect'

/**
 * The line under an exercise that has failed at its load, by where its
 * failures stand (`PlannedWorkout.deloadStandingOf`): "Failure N of M before
 * a deload"; once N reaches M — as after an edit lowered M — that the next
 * failed workout deloads; or, with the load at its rule's floor, that no
 * deload can happen.
 */
const failuresLineOf = (plannedWorkoutExercise: PlannedWorkout.Exercise): string => {
  const consecutiveFailures = PlannedWorkout.consecutiveFailuresOf(plannedWorkoutExercise)
  const failuresCounted = `${formatCount(consecutiveFailures, 'failure')} in a row`
  return Match.value(PlannedWorkout.deloadStandingOf(plannedWorkoutExercise)).pipe(
    Match.when(
      'counting',
      () =>
        `Failure ${consecutiveFailures} of ${PlannedWorkout.failuresBeforeDeloadOf(plannedWorkoutExercise)} before a deload`
    ),
    Match.when('due', () => `${failuresCounted}: the next failed workout deloads`),
    Match.when(
      'heldAtFloor',
      () => `${failuresCounted}: already at its lowest load, so a failure holds it here`
    ),
    Match.exhaustive
  )
}

export { failuresLineOf }
