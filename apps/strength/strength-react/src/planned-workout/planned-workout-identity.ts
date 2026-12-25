import { type PlannedWorkout, TrainingPlanDefinition } from '@wildflowerhealthio/strength-core'
import { Option, Schema } from 'effect'

/**
 * Which planned workout an entry is for: the training plan definition's url,
 * the day due, and the id of the latest completed workout it follows (`None`
 * before the first).
 *
 * @remarks
 * Any workout logged under the training plan definition moves the latest
 * completed one on, so the identity changes whenever the workout due does —
 * even the same day again at the same loads. A load changed by hand does not
 * change it: the changed exercise works at another `ExerciseRequest`, and the
 * sets entered are keyed by request (`WorkoutEntry`), so that exercise's go
 * while the rest of the workout carries on. A restart at new loads is the same
 * for every exercise at once.
 *
 * `PlannedWorkoutView` keys its form by it, starting afresh with nothing
 * entered when it changes; a caller that keeps an entry keeps this beside it
 * (hence a `Schema`) and resumes the entry only for the same identity. It does
 * not name the lifter: a view shows one lifter's workout, and a kept entry is
 * kept under its lifter.
 */
const PlannedWorkoutIdentity = Schema.Struct({
  trainingPlanDefinitionUrl: Schema.String,
  dayLabel: Schema.String,
  latestCompletedWorkoutProcedureId: Schema.OptionFromNullOr(Schema.String),
})
type PlannedWorkoutIdentity = typeof PlannedWorkoutIdentity.Type

/** The identity of `plannedWorkout`. */
const plannedWorkoutIdentityOf = (plannedWorkout: PlannedWorkout.Type): PlannedWorkoutIdentity => ({
  trainingPlanDefinitionUrl: plannedWorkout.trainingPlanDefinition.url,
  dayLabel: TrainingPlanDefinition.Day.labelOf(plannedWorkout.trainingPlanDefinitionDay),
  latestCompletedWorkoutProcedureId: Option.map(
    plannedWorkout.latestCompletedWorkoutProcedure,
    ({ id }) => id
  ),
})

/** {@link plannedWorkoutIdentityOf} as one string, e.g. for a React `key`. */
const plannedWorkoutKeyOf = (plannedWorkout: PlannedWorkout.Type): string =>
  JSON.stringify(
    Schema.encodeSync(PlannedWorkoutIdentity)(plannedWorkoutIdentityOf(plannedWorkout))
  )

export { PlannedWorkoutIdentity, plannedWorkoutIdentityOf, plannedWorkoutKeyOf }
