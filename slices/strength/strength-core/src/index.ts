/**
 * Pure strength-training plans, as the FHIR R4 resources that store them. A
 * {@link TrainingPlanDefinition} is a `PlanDefinition`: its days
 * (`TrainingPlanDefinition.Day`) cycle in order, each running exercises
 * (definitions, `TrainingPlanDefinition.Exercise`) — an
 * {@link ExerciseConcept}, sets × reps, and the
 * `TrainingPlanDefinition.ProgressionRule` its load moves by. An
 * {@link ExerciseRequest} is a `ServiceRequest` for one exercise — sets × reps
 * at one {@link Load}. A {@link WorkoutProcedure} is a `Procedure`: one day of
 * the training plan definition as the lifter performs it, carrying out the
 * `ExerciseRequest`s it is `basedOn`, and each {@link ExerciseSetObservation}
 * is an `Observation` of one set, `basedOn` its `ExerciseRequest` and
 * `partOf` its workout. `ExerciseRequest.progress` is the increment / hold /
 * deload decision over the completed workouts, and
 * `ExerciseRequest.makeForEachExercise` starts a training plan definition. A
 * {@link PlannedWorkout} is the workout due next, derived and never stored;
 * `PlannedWorkout.submit` turns the reps entered into the completed workout,
 * its sets and each `ExerciseRequest`'s progression. A
 * {@link SubmittedWorkout} is the latest completed workout read back with
 * everything submitting it wrote; `SubmittedWorkout.remove` takes it off the
 * record and `SubmittedWorkout.correct` puts its reps right, each making the
 * progression that followed again. {@link LiftProgress} is
 * a lift's attempts over the completed workouts, each at the load it was
 * judged against, and a {@link PerformedWorkout} one completed workout with how
 * long its sets took and the rest between them, both also derived. A
 * {@link HeartRateTrace} is a lifter's heart rate over a workout as a watch
 * measures it; {@link WorkoutHeartRate} cuts it into the
 * {@link HeartRateObservation}s that store it, one `Observation` for each set
 * and one for each rest, `partOf` the workout.
 * {@link StrongLifts5x5} is a template; {@link ExerciseParameter} and {@link StrengthFeature} hold
 * the lifting codes. {@link BarLoading} says how much goes on each side of a
 * bar for a load, {@link WarmUpSet} the warm-up sets before a work load, and
 * {@link BarbellLift} both for an exercise of a planned workout.
 *
 * Each concept is a namespace: a `Schema` narrowing the decoded `fhir-r4`
 * type, the `Type` it decodes to, a `make` that builds one, and getters for
 * what it holds. No DOM, no React, no platform imports, no clock of its own —
 * the UI renders what this package decides.
 *
 * @packageDocumentation
 */
export { BarLoading } from './bar-loading/index.ts'
export { BarbellLift } from './barbell-lift/index.ts'
export { ExerciseConcept } from './exercise/index.ts'
export { ExerciseRequest } from './exercise-request/index.ts'
export { HeartRateObservation } from './heart-rate-observation/index.ts'
export { HeartRateTrace } from './heart-rate-trace/index.ts'
export { ExerciseSetObservation } from './exercise-set-observation/index.ts'
export { StrengthFeature } from './strength-feature/index.ts'
export { ExerciseParameter } from './exercise-parameter/index.ts'
export { LiftProgress } from './lift-progress/index.ts'
export { Load } from './load/index.ts'
export { PerformedWorkout } from './performed-workout/index.ts'
export { PlannedWorkout } from './planned-workout/index.ts'
export { StrongLifts5x5 } from './plans/index.ts'
export { SubmittedWorkout } from './submitted-workout/index.ts'
export { TrainingPlanDefinition } from './training-plan-definition/index.ts'
export { WarmUpSet } from './warm-up-set/index.ts'
export { WorkoutHeartRate } from './workout-heart-rate/index.ts'
export { WorkoutProcedure } from './workout-procedure/index.ts'
