import type { JSX } from 'react'

import {
  WorkoutCorrectionForm,
  type WorkoutCorrectionFormProps,
} from './workout-correction-form.tsx'

/** {@link WorkoutCorrectionView}'s props: those of the form it shows for the workout corrected. */
type WorkoutCorrectionViewProps = WorkoutCorrectionFormProps

/**
 * The **workout correction**: the latest workout's sets, opened on the reps
 * recorded, with the set buttons and reps choices Today enters them with; what
 * each exercise's decision becomes with the reps as entered ("was Increase"
 * beside one that changes); and "Save", which hands `saveCorrection`
 * what `correct` made of them.
 *
 * @remarks
 * Every value comes from `strength-core`: the exercises, loads and "failure N
 * of M" are `SubmittedWorkout.plannedWorkoutBefore`'s, as they stood before
 * the workout, and the decisions are the caller's `SubmittedWorkout.correct`,
 * run again on every change. A set put back to "Not done" is left out, so the
 * sets after it move up one. "Save" is enabled once the reps
 * differ from those recorded and at least one set is entered.
 *
 * What is entered resets when another workout is corrected (the form is keyed
 * by the workout's `Procedure` id), and stays when the same workout is handed
 * again as a later read found it. A refusal from `correct` that the workout
 * can no longer be changed is said in the history's words, with nothing to
 * save.
 */
const WorkoutCorrectionView = (props: WorkoutCorrectionViewProps): JSX.Element => (
  <WorkoutCorrectionForm key={props.submittedWorkout.workoutProcedure.id} {...props} />
)

export { WorkoutCorrectionView }
export type { WorkoutCorrectionViewProps }
