import { type PlannedWorkout, TrainingPlanDefinition } from '@wildflowerhealthio/strength-core'
import { Option } from 'effect'

/**
 * Which planned workout an entry is for, as one string: the training plan
 * definition's url, the day due, and the id of the latest completed workout
 * it follows (`null` before the first).
 *
 * @remarks
 * Any workout logged under the training plan definition moves the latest
 * completed one on, so the key changes whenever the workout due does —
 * even the same day again at the same loads. A load changed by hand does not
 * change it: the changed exercise works at another `ExerciseRequest`, and the
 * sets entered are keyed by request (`WorkoutEntry`), so that exercise's go
 * while the rest of the workout carries on. A restart at new loads is the same
 * for every exercise at once.
 *
 * It does not name the lifter: a view shows one lifter's workout, and a
 * caller that keeps an entry under it names the lifter beside it.
 */
const plannedWorkoutKeyOf = (plannedWorkout: PlannedWorkout.Type): string =>
  JSON.stringify([
    plannedWorkout.trainingPlanDefinition.url,
    TrainingPlanDefinition.Day.labelOf(plannedWorkout.trainingPlanDefinitionDay),
    Option.getOrNull(Option.map(plannedWorkout.latestCompletedWorkoutProcedure, ({ id }) => id)),
  ])

export { plannedWorkoutKeyOf }
