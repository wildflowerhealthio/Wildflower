import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Match } from 'effect'
import { type JSX, useState } from 'react'

import type { ChangeableLatestWorkout, LatestWorkoutChange } from './latest-workout-change.ts'
import { RemoveWorkoutConfirmDialog } from './remove-workout-confirm-dialog.tsx'
import styles from './latest-workout-actions.module.css'

/**
 * "Correct", which opens the workout's sets, and "Remove", which asks first
 * ({@link RemoveWorkoutConfirmDialog}).
 *
 * @remarks
 * Whether the question is open is this component's own, and it is mounted
 * only while the workout can be changed: once the workout cannot, the
 * question is gone for good, and only another tap on "Remove" asks again.
 */
const CorrectAndRemoveButtons = ({
  submittedWorkout,
  removed,
  startRemoval,
  startCorrection,
  removeWorkout,
  pending,
}: ChangeableLatestWorkout): JSX.Element => {
  const [confirmingRemoval, setConfirmingRemoval] = useState(false)
  return (
    <>
      <div className={styles['latest-workout-actions__buttons']}>
        <button
          type="button"
          className={cn('button-3 outline', styles['latest-workout-actions__button'])}
          disabled={pending}
          onClick={startCorrection}
        >
          Correct
        </button>
        <button
          type="button"
          className={cn('button-3 outline', styles['latest-workout-actions__button'])}
          disabled={pending}
          onClick={() => {
            startRemoval()
            setConfirmingRemoval(true)
          }}
        >
          Remove
        </button>
      </div>
      {confirmingRemoval ? (
        <RemoveWorkoutConfirmDialog
          submittedWorkout={submittedWorkout}
          removed={removed}
          pending={pending}
          onConfirm={() => {
            setConfirmingRemoval(false)
            removeWorkout()
          }}
          onCancel={() => {
            setConfirmingRemoval(false)
          }}
        />
      ) : null}
    </>
  )
}

/**
 * What the history shows under its latest workout: why the last attempt at
 * a change failed, over "Correct" and "Remove"
 * ({@link CorrectAndRemoveButtons}) or, when the workout can no longer be
 * changed, the sentence that says why.
 */
const LatestWorkoutActions = ({
  latestWorkoutChange,
}: {
  readonly latestWorkoutChange: LatestWorkoutChange
}): JSX.Element => (
  <div className={styles['latest-workout-actions']}>
    <ErrorBanner error={latestWorkoutChange.error} />
    {Match.value(latestWorkoutChange).pipe(
      Match.when({ kind: 'changeable' }, (changeable) => (
        <CorrectAndRemoveButtons {...changeable} />
      )),
      Match.when({ kind: 'unchangeable' }, ({ whyNot }) => (
        <p className={cn('text-body-4', styles['latest-workout-actions__unchangeable'])}>
          {whyNot}
        </p>
      )),
      Match.exhaustive
    )}
  </div>
)

export { LatestWorkoutActions }
