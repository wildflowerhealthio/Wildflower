import { WorkoutProcedure } from '@wildflowerhealthio/strength-core'
import { DateTime } from 'effect'

/** A workout by the day it performed, e.g. `"Workout A"`. */
const workoutDayTitleOf = (workoutProcedure: WorkoutProcedure.Type): string =>
  `Workout ${WorkoutProcedure.dayLabelOf(workoutProcedure)}`

/**
 * A workout by its day and the date it started in the viewer's zone, e.g.
 * `"Workout A · Mon, Sep 21, 2026"`. The formatter is made per call: an
 * `Intl.DateTimeFormat` fixes the zone it was made in.
 */
const workoutTitleOf = (workoutProcedure: WorkoutProcedure.Type): string =>
  `${workoutDayTitleOf(workoutProcedure)} · ${new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(DateTime.toDateUtc(WorkoutProcedure.startOf(workoutProcedure)))}`

export { workoutDayTitleOf, workoutTitleOf }
