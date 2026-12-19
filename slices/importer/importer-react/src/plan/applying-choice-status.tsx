import { InlineSpinner } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import type { JSX } from 'react'
import { createPortal } from 'react-dom'

import { updatingReferencesMessage } from './wording/plan-text.ts'
import styles from './applying-choice-status.module.css'

/** What {@link ApplyingChoiceStatus} says, and where. */
interface ApplyingChoiceStatusProps {
  /** How many records the choice lands the references of elsewhere. */
  readonly referrersRetargeted: number
  /** The open dialog the reviewer is in, which it shows in; `None` to show it in place, over the page. */
  readonly dialog: Option.Option<HTMLDialogElement>
}

/**
 * That a choice which lands many records' references elsewhere is being
 * applied: a status line with a spinner, at the top of the window, over a
 * layer that takes the pointer from the page under it. It takes no focus.
 *
 * @remarks
 * A modal dialog makes the page behind it inert, unseen by assistive tech,
 * so while the reviewer is in one the status shows in that dialog.
 */
const ApplyingChoiceStatus = ({
  referrersRetargeted,
  dialog,
}: ApplyingChoiceStatusProps): JSX.Element => {
  const status = (
    <div className={styles['applying-choice-status']}>
      <p role="status" className={styles['applying-choice-status__line']}>
        <InlineSpinner />
        {updatingReferencesMessage(referrersRetargeted)}
      </p>
    </div>
  )
  return dialog.pipe(
    Option.map((inDialog) => createPortal(status, inDialog)),
    Option.getOrElse(() => status)
  )
}

export { ApplyingChoiceStatus }
