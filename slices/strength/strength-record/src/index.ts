/**
 * A lifter's strength-training record, read off a FHIR server through a
 * SMART client (`fhir-r4-react/smart`): every page of each search, each
 * resource decoded into `strength-core`'s narrowed type, and every resource
 * that did not decode counted rather than dropped in silence.
 *
 * - {@link readTrainingRecord} — what an app opens on: the lifter's active
 *   `ExerciseRequest`s and the program they follow, with its workouts and
 *   the sets against each request: everything `PlannedWorkout.make` takes.
 * - {@link readWorkoutHistory} — every completed workout with its sets and
 *   the `ExerciseRequest`s it carried out.
 * - {@link isProcedureStored} — whether a workout was ever written under an
 *   id, removed ones included.
 * - {@link UnreadableCounts} — how many resources of each lifting type a
 *   read found but could not use.
 *
 * @packageDocumentation
 */
export { isProcedureStored } from './is-procedure-stored.ts'
export { type ReadFailure } from './read-every-page.ts'
export { type CurrentTraining, readTrainingRecord, type TrainingRecord } from './training-record.ts'
export { NO_UNREADABLE, type UnreadableCounts } from './unreadable-counts.ts'
export { readWorkoutHistory, type WorkoutHistory } from './workout-history.ts'
