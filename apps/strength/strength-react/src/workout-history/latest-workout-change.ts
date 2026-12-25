import type { SubmittedWorkout } from '@wildflowerhealthio/strength-core'
import type { Either } from 'effect'

/**
 * The lifter's latest workout as one that may be corrected or removed: what
 * the history offers on it, and nowhere else.
 */
interface LatestWorkoutChange {
  /** The latest workout, with everything submitting it wrote. */
  readonly submittedWorkout: SubmittedWorkout.Type
  /**
   * What removing it writes (`SubmittedWorkout.remove`), or why it can no
   * longer be removed or corrected.
   */
  readonly removal: Either.Either<
    SubmittedWorkout.Removed,
    SubmittedWorkout.WorkoutStartedSinceSubmitted | SubmittedWorkout.ExerciseChangedSinceSubmitted
  >
  /** Called on "Correct", to open the workout's sets. */
  readonly startCorrection: () => void
  /** Called once the lifter confirms "Remove", with what removing it writes. */
  readonly removeWorkout: (removed: SubmittedWorkout.Removed) => void
  /** A write is under way: both actions are disabled until it settles. */
  readonly pending: boolean
  /** Why the last removal failed, shown above the actions; `null` or absent when it didn't. */
  readonly error?: unknown
}

export type { LatestWorkoutChange }
