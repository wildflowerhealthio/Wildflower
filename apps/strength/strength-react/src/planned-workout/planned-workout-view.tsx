import type { PlannedWorkout } from '@wildflowerhealthio/strength-core'
import { TrainingPlanDefinition } from '@wildflowerhealthio/strength-core'
import { Option } from 'effect'
import type { JSX } from 'react'

import { PlannedWorkoutForm, type PlannedWorkoutFormProps } from './planned-workout-form.tsx'

/** {@link PlannedWorkoutView}'s props: those of the form it shows for the workout due. */
type PlannedWorkoutViewProps = PlannedWorkoutFormProps

/**
 * Identifies one planned workout: its training plan definition, its day and
 * the completed workout it follows — so a workout submitted and planned again
 * (even the same day at the same loads) starts with nothing entered, while
 * one whose load was changed by hand is still the same workout.
 */
const plannedWorkoutKeyOf = (plannedWorkout: PlannedWorkout.Type): string =>
  [
    plannedWorkout.trainingPlanDefinition.url,
    TrainingPlanDefinition.Day.labelOf(plannedWorkout.trainingPlanDefinitionDay),
    ...Option.toArray(plannedWorkout.latestCompletedWorkoutProcedure).map(({ id }) => id),
  ].join('|')

/**
 * The **planned workout**: the day due, and each of its exercises with its
 * load, sets × reps, how many failures in a row it has toward a deload, and a
 * button per set to enter the reps done.
 *
 * @remarks
 * Every value comes from `strength-core`: the day and exercises from the
 * `PlannedWorkout`, the load and sets × reps from its `ExerciseRequest`, and
 * "failure N of M" from `PlannedWorkout.consecutiveFailuresOf` and
 * `failuresBeforeDeloadOf` (shown once N is above 0).
 *
 * Each set button starts not done. A tap enters the reps asked for; a tap on
 * a done set opens its reps choices (0 to the reps asked for, and "Not
 * done"), so a set is put right in two taps. The next set to do, the first
 * not done of the first exercise with one, is marked. "Submit workout" hands `onSubmit` the
 * entered sets of each exercise in set order (a set not done is left out, so
 * an exercise with none is no attempt and holds), with the workout's span;
 * it is enabled once a set is entered. With sets not done it asks first,
 * saying how many ("10 sets not entered. Finish the workout anyway?"), and
 * hands the workout over only on "Finish workout".
 *
 * "Change weight" on an exercise opens an editor of its load in place
 * (`ExerciseLoadChange`), and its "Save" hands `onChangeLoad` the exercise
 * and the load to work at from now on. Sets are entered against the
 * `ExerciseRequest` shown, so once the change is written and the exercise
 * shows the one issued in its place, the sets entered for it at the load it
 * had are gone — the editor says so first — and the sets entered for the
 * other exercises stay. A change whose write failed is passed back as
 * `unwrittenLoadChange` until it is written.
 *
 * What is entered resets when another workout is planned (see
 * {@link plannedWorkoutKeyOf}). The view keeps nothing past its unmount: a
 * caller that keeps the entry has each change through `onEntryChange` and
 * hands it back as `resumedEntry` when the same planned workout opens again.
 */
const PlannedWorkoutView = (props: PlannedWorkoutViewProps): JSX.Element => (
  <PlannedWorkoutForm key={plannedWorkoutKeyOf(props.plannedWorkout)} {...props} />
)

export { PlannedWorkoutView }
export type { WorkoutEntry } from './workout-entry.ts'
export type { WorkoutSubmission } from './workout-submission.ts'
export type { PlannedWorkoutViewProps }
