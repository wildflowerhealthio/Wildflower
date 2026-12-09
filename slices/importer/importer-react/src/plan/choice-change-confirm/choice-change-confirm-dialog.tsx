import { ConfirmDialog } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'

import type { ChoiceChangeConfirmText } from '../wording/plan-text.ts'

/** What {@link ChoiceChangeConfirmDialog} shows and does. */
interface ChoiceChangeConfirmDialogProps {
  /** What the confirm says about the change asked about; `None` while nothing is asked. */
  readonly text: Option.Option<ChoiceChangeConfirmText>
  /** The reviewer said yes: close, then make the change. */
  readonly onConfirm: () => void
  /** The reviewer said no: close, changing nothing. */
  readonly onCancel: () => void
}

/**
 * The confirm before a choice change that removes edits
 * (`ChoiceChangeConfirmHost`): its title, its line and its action, then
 * Cancel. Closed while nothing is asked.
 */
const ChoiceChangeConfirmDialog = ({
  text,
  onConfirm,
  onCancel,
}: ChoiceChangeConfirmDialogProps): JSX.Element => {
  const shown = Option.getOrNull(text)
  return (
    <ConfirmDialog
      open={Option.isSome(text)}
      title={shown?.title}
      confirmLabel={shown?.confirmLabel ?? ''}
      destructive
      pending={false}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {shown?.line}
    </ConfirmDialog>
  )
}

export { ChoiceChangeConfirmDialog }
