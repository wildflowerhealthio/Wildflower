import { ConfirmDialog } from '@wildflowerhealthio/react-tundraish'
import {
  ExerciseConcept,
  ExerciseRequest,
  type SubmittedWorkout,
} from '@wildflowerhealthio/strength-core'
import type { JSX } from 'react'

import { formatLoad } from '../load-format.ts'
import { workoutDayTitleOf, workoutTitleOf } from '../workout-title.ts'

/** `"1 set"`, `"15 sets"`. */
const setCountOf = (count: number): string => (count === 1 ? '1 set' : `${count} sets`)

/**
 * Asks before the latest workout is removed, saying what comes off the
 * record and what goes back: each load the workout moved, and the day due.
 * Open for as long as it is mounted.
 */
const RemoveWorkoutConfirmDialog = ({
  submittedWorkout,
  removed,
  pending,
  onConfirm,
  onCancel,
}: {
  readonly submittedWorkout: SubmittedWorkout.Type
  /** What removing the workout writes: each request it reopens is a load that goes back. */
  readonly removed: SubmittedWorkout.Removed
  /** A write is under way: "Remove workout" is disabled. */
  readonly pending: boolean
  readonly onConfirm: () => void
  readonly onCancel: () => void
}): JSX.Element => {
  const loadsGoingBack = removed.reopenedExerciseRequests.map(
    (exerciseRequest) =>
      `${ExerciseConcept.nameOf(ExerciseRequest.exerciseOf(exerciseRequest))} goes back to ${formatLoad(ExerciseRequest.loadOf(exerciseRequest))}`
  )
  const dayTitle = workoutDayTitleOf(submittedWorkout.workoutProcedure)
  return (
    <ConfirmDialog
      open
      title="Remove Workout?"
      confirmLabel="Remove workout"
      destructive
      pending={pending}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {workoutTitleOf(submittedWorkout.workoutProcedure)} and its{' '}
      {setCountOf(removed.withdrawnObservations.length)} come off your record.{' '}
      {loadsGoingBack.length === 0
        ? 'No load changes'
        : new Intl.ListFormat('en-US', { type: 'conjunction' }).format(loadsGoingBack)}
      , and {dayTitle} is due again.
    </ConfirmDialog>
  )
}

export { RemoveWorkoutConfirmDialog }
