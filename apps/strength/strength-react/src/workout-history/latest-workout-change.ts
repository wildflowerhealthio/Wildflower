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
   * What removing it writes (`SubmittedWorkout.remove`) on the record as
   * shown, which the confirm describes, or why it can no longer be removed
   * or corrected.
   */
  readonly removal: Either.Either<
    SubmittedWorkout.Removed,
    SubmittedWorkout.WorkoutStartedSinceSubmitted | SubmittedWorkout.ExerciseChangedSinceSubmitted
  >
  /** Called on "Remove", before the lifter is asked: the moment to read the record afresh. */
  readonly startRemoval: () => void
  /** Called on "Correct", to open the workout's sets. */
  readonly startCorrection: () => void
  /**
   * Called once the lifter confirms "Remove": the caller works out what
   * removing it writes from the record as it then reads.
   */
  readonly removeWorkout: () => void
  /** The record is being read or written: both actions, and the confirm, are disabled until it settles. */
  readonly pending: boolean
  /** Why the last removal failed, shown above the actions; `null` or absent when it didn't. */
  readonly error?: unknown
}

export type { LatestWorkoutChange }
