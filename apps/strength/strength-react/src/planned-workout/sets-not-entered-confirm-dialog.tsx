import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import { ConfirmDialog } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

/**
 * Asks before a workout is submitted with sets not entered, saying how many:
 * "Finish workout" submits it as it stands, Cancel goes back to the sets.
 */
const SetsNotEnteredConfirmDialog = ({
  open,
  setsNotEnteredCount,
  pending,
  onConfirm,
  onCancel,
}: {
  readonly open: boolean
  /** How many sets of the workout have no reps entered. */
  readonly setsNotEnteredCount: number
  /** A workout is being written: "Finish workout" is disabled. */
  readonly pending: boolean
  readonly onConfirm: () => void
  readonly onCancel: () => void
}): JSX.Element => (
  <ConfirmDialog
    open={open}
    title="Finish Workout?"
    confirmLabel="Finish workout"
    pending={pending}
    onConfirm={onConfirm}
    onCancel={onCancel}
  >
    {formatCount(setsNotEnteredCount, 'set')} not entered. Finish the workout anyway?
  </ConfirmDialog>
)

export { SetsNotEnteredConfirmDialog }
