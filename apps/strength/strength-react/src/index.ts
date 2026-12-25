/**
 * Browser UI for strength-training plans: the screens a lifting app shows.
 * {@link PlannedWorkoutView} is the workout due, the reps of each set entered
 * and submitted at once; {@link SubmittedWorkoutView} what submitting it did
 * to each exercise's load; {@link StartTrainingPlanDefinitionView} starts a
 * training plan definition at a load per exercise;
 * {@link TrainingPlanDefinitionEditor} creates or edits one (or seeds one from
 * StrongLifts 5×5); {@link WorkoutHistoryView} lists the completed
 * workouts, offering a correction or a removal on the latest;
 * {@link WorkoutCorrectionView} puts that workout's reps right; and
 * {@link LiftProgressView} charts each lift's load across them.
 *
 * Components take `strength-core`'s narrowed FHIR resources as plain props and
 * hand back callbacks; they never fetch, mint an id or read the clock unless
 * passed one. Every decision — the workout due, whether an attempt met its
 * `ExerciseRequest`, where a load goes next — comes from `strength-core`, and
 * every value is read with its getters.
 *
 * @packageDocumentation
 */
export {
  LiftProgressView,
  type LiftProgressViewProps,
} from './lift-progress/lift-progress-view.tsx'
export {
  PlannedWorkoutIdentity,
  plannedWorkoutIdentityOf,
  plannedWorkoutKeyOf,
} from './planned-workout/planned-workout-identity.ts'
export {
  PlannedWorkoutView,
  type PlannedWorkoutViewProps,
  type WorkoutEntry,
  type WorkoutSubmission,
} from './planned-workout/planned-workout-view.tsx'
export {
  StartTrainingPlanDefinitionView,
  type StartTrainingPlanDefinitionViewProps,
  type TrainingPlanDefinitionStart,
} from './start-training-plan-definition/start-training-plan-definition-view.tsx'
export {
  SubmittedWorkoutView,
  type SubmittedWorkoutViewProps,
} from './submitted-workout/submitted-workout-view.tsx'
export {
  TrainingPlanDefinitionEditor,
  type TrainingPlanDefinitionEditorProps,
} from './training-plan-definition-editor/training-plan-definition-editor.tsx'
export {
  type CorrectionToSave,
  WorkoutCorrectionView,
  type WorkoutCorrectionViewProps,
} from './workout-correction/workout-correction-view.tsx'
export {
  type LatestWorkoutChange,
  WorkoutHistoryView,
  type WorkoutHistoryViewProps,
} from './workout-history/workout-history-view.tsx'
