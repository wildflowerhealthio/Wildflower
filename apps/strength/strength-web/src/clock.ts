import { DateTime } from 'effect'

/**
 * The app's one clock: a workout's start and end, when an `ExerciseRequest` is
 * issued, and which year a progress row's dates are read in.
 */
const now = (): DateTime.Utc => DateTime.unsafeNow()

export { now }
