import type { PlannedWorkout } from '@wildflowerhealthio/strength-core'
import type { DateTime } from 'effect'

/**
 * A planned workout as the lifter performed it: what `PlannedWorkout.submit`
 * needs beside the planned workout itself, the lifter and the ids the app
 * mints.
 */
interface WorkoutSubmission {
  /**
   * The sets entered, by exercise id, in set order, each with its reps and
   * whether it was clean and none timed; an exercise with none entered is
   * absent.
   */
  readonly setsByExerciseId: PlannedWorkout.SetsByExerciseId
  /** When the first set was entered. */
  readonly start: DateTime.Utc
  /** When the workout was submitted. */
  readonly end: DateTime.Utc
}

export type { WorkoutSubmission }
