import { LiftProgress, WorkoutProcedure } from '@wildflowerhealthio/strength-core'
import { DateTime } from 'effect'

/** When an attempt's workout started, as a `Date`. */
const startDateOf = (judgedAttempt: LiftProgress.JudgedAttempt): Date =>
  DateTime.toDateUtc(WorkoutProcedure.startOf(LiftProgress.workoutProcedureOf(judgedAttempt)))

/**
 * The date an attempt's workout started in the viewer's zone, e.g.
 * `"Sep 21"`, or with its year, `"Sep 21, 2026"`. The formatter is made per
 * call: an `Intl.DateTimeFormat` fixes the zone it was made in.
 */
const workoutDateOf = (
  judgedAttempt: LiftProgress.JudgedAttempt,
  { withYear }: { readonly withYear: boolean }
): string =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  }).format(startDateOf(judgedAttempt))

/**
 * The date an attempt's workout started, as read on `now`: without its year
 * when that is the viewer's current year (`"Sep 21"`), with it otherwise
 * (`"Sep 21, 2026"`), so a date a year back never reads as this year's.
 */
const workoutDateAsOf = ({
  now,
  judgedAttempt,
}: {
  readonly now: DateTime.Utc
  readonly judgedAttempt: LiftProgress.JudgedAttempt
}): string => {
  const yearFormat = new Intl.DateTimeFormat('en-US', { year: 'numeric' })
  return workoutDateOf(judgedAttempt, {
    withYear:
      yearFormat.format(startDateOf(judgedAttempt)) !== yearFormat.format(DateTime.toDateUtc(now)),
  })
}

export { workoutDateAsOf, workoutDateOf }
