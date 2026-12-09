import { ConfirmDialog } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'

import type { ChoiceChangeConfirmText } from '../wording/plan-text.ts'

/** A choice change waiting on the reviewer's yes: what the confirm says, and the change. */
interface AskedChoiceChange {
  readonly text: ChoiceChangeConfirmText
  readonly change: () => void
}

/** What {@link ChoiceChangeConfirm} shows and does. */
interface ChoiceChangeConfirmProps {
  /** The change asked about; `None` while nothing is asked. */
  readonly asked: Option.Option<AskedChoiceChange>
  /** The reviewer said yes: make the change, then close. */
  readonly onConfirm: () => void
  /** The reviewer said no: close, changing nothing. */
  readonly onCancel: () => void
}

/**
 * The confirm before a choice change that removes edits
 * (`useChoiceChangeConfirm`): its title, its line and its action, then
 * Cancel. Closed while nothing is asked.
 */
const ChoiceChangeConfirm = ({
  asked,
  onConfirm,
  onCancel,
}: ChoiceChangeConfirmProps): JSX.Element => {
  const text = Option.getOrNull(Option.map(asked, (askedChange) => askedChange.text))
  return (
    <ConfirmDialog
      open={Option.isSome(asked)}
      title={text?.title}
      confirmLabel={text?.confirmLabel ?? ''}
      destructive
      pending={false}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {text?.line}
    </ConfirmDialog>
  )
}

export { ChoiceChangeConfirm }
export type { AskedChoiceChange, ChoiceChangeConfirmProps }
