import { WorkoutProcedure } from '@wildflowerhealthio/strength-core-js'
import { DateTime } from 'effect'

import type { LiftAttempt } from './lift-progress.ts'

/**
 * The date an attempt's workout started in the viewer's zone, e.g.
 * `"Sep 21"`, or with its year, `"Sep 21, 2026"`. The formatter is made per
 * call: an `Intl.DateTimeFormat` fixes the zone it was made in.
 */
const workoutDateOf = (
  liftAttempt: LiftAttempt,
  { withYear }: { readonly withYear: boolean }
): string =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  }).format(DateTime.toDateUtc(WorkoutProcedure.startOf(liftAttempt.attempt.workoutProcedure)))

export { workoutDateOf }
