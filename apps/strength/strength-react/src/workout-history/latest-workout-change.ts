import type { SubmittedWorkout } from '@wildflowerhealthio/strength-core'

/**
 * The lifter's latest workout as the history shows it under its exercises:
 * one that may be corrected or removed, with both offered, or one that may
 * not, with why. No other workout has either.
 */
type LatestWorkoutChange = ChangeableLatestWorkout | UnchangeableLatestWorkout

/** What both cases say of the workout. */
interface LatestWorkout {
  /** The id of the workout's `Procedure`: the history shows this under that workout. */
  readonly procedureId: string
  /** Why the last attempt at a change failed, shown above the actions or the reason; `null` or absent when none did. */
  readonly error?: unknown
}

/** The latest workout, open to a correction or a removal. */
interface ChangeableLatestWorkout extends LatestWorkout {
  readonly kind: 'changeable'
  /** The workout, with everything submitting it wrote. */
  readonly submittedWorkout: SubmittedWorkout.Type
  /** What removing it writes (`SubmittedWorkout.remove`) on the record as shown, which the confirm describes. */
  readonly removed: SubmittedWorkout.Removed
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
}

/** The latest workout, which can no longer be corrected or removed. */
interface UnchangeableLatestWorkout extends LatestWorkout {
  readonly kind: 'unchangeable'
  /** Why, as a sentence the lifter reads in place of the two actions. */
  readonly whyNot: string
}

export type { ChangeableLatestWorkout, LatestWorkoutChange, UnchangeableLatestWorkout }
