import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Either, Option } from 'effect'
import { Fragment, type JSX, useState } from 'react'

import type { LatestWorkoutChange } from './latest-workout-change.ts'
import { RemoveWorkoutConfirmDialog } from './remove-workout-confirm-dialog.tsx'
import { unchangeableReasonOf } from './unchangeable-reason.ts'
import styles from './latest-workout-actions.module.css'

/**
 * The two things the latest workout of a history offers: "Correct", which
 * opens its sets, and "Remove", which asks first
 * ({@link RemoveWorkoutConfirmDialog}). When something has been built on the
 * workout since, a line says why neither is offered.
 */
const LatestWorkoutActions = ({
  submittedWorkout,
  removal,
  startRemoval,
  startCorrection,
  removeWorkout,
  pending,
  error,
}: LatestWorkoutChange): JSX.Element => {
  const [confirmingRemoval, setConfirmingRemoval] = useState(false)
  return (
    <div className={styles['latest-workout-actions']}>
      <ErrorBanner error={error} />
      {Either.getLeft(removal).pipe(
        Option.map((refusal) => (
          <p
            key="unchangeable"
            className={cn('text-body-4', styles['latest-workout-actions__unchangeable'])}
          >
            {unchangeableReasonOf(submittedWorkout, refusal)}
          </p>
        )),
        Option.getOrNull
      )}
      {Either.getRight(removal).pipe(
        Option.map((removed) => (
          <Fragment key="actions">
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
          </Fragment>
        )),
        Option.getOrNull
      )}
    </div>
  )
}

export { LatestWorkoutActions }
