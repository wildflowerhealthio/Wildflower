import type { JSX } from 'react'

import {
  type CorrectionToSave,
  WorkoutCorrectionForm,
  type WorkoutCorrectionFormProps,
} from './workout-correction-form.tsx'

/** {@link WorkoutCorrectionView}'s props: those of the form it shows for the workout corrected. */
type WorkoutCorrectionViewProps = WorkoutCorrectionFormProps

/**
 * The **workout correction**: the latest workout's sets, opened on the reps
 * recorded, with the set buttons and reps choices Today enters them with; what
 * each exercise's decision becomes with the reps as entered ("was Increase"
 * beside one that changes, "was → 50 lb" beside one whose next load alone
 * does, as after an edit of its rule); and "Save", which hands
 * `saveCorrection` the sets entered and the recorded sets they were entered
 * over.
 *
 * @remarks
 * Every value comes from `strength-core`: the exercises, loads and "failure N
 * of M" are `SubmittedWorkout.plannedWorkoutBefore`'s, as they stood before
 * the workout, and the decisions are the caller's `SubmittedWorkout.correct`,
 * run again on every change. A set put back to "Not done" is left out: the
 * sets after it move up one, each with its own span. A set entered past those
 * recorded has no span. "Save" is enabled once the sets differ from those
 * recorded and at least one is entered.
 *
 * What is entered resets when another workout is corrected (the form is keyed
 * by the workout's `Procedure` id), and stays when the same workout is handed
 * again as a later read found it. When that read holds other sets than the
 * form opened on, and they are not the ones entered, they were changed
 * elsewhere: a line above the actions says so, each exercise the lifter has
 * not touched shows the sets now recorded, and one they have keeps what they
 * entered (`correction-entry.ts`). A refusal from `correct` is shown by its
 * message where the decisions would be, with nothing to save.
 */
const WorkoutCorrectionView = (props: WorkoutCorrectionViewProps): JSX.Element => (
  <WorkoutCorrectionForm key={props.submittedWorkout.workoutProcedure.id} {...props} />
)

export { WorkoutCorrectionView }
export type { CorrectionToSave, WorkoutCorrectionViewProps }
