import { InlineSpinner } from '@wildflowerhealthio/react-tundraish'
import { type JSX, useLayoutEffect, useRef } from 'react'

import { updatingReferencesMessage } from './wording/plan-text.ts'
import styles from './applying-choice-status-overlay.module.css'

/** What {@link ApplyingChoiceStatusOverlay} says. */
interface ApplyingChoiceStatusOverlayProps {
  /** How many records the choice lands the references of elsewhere. */
  readonly retargetedReferrerCount: number
}

/**
 * That a choice which lands many records' references elsewhere is being
 * applied: a status line with a spinner in a card at the top of the
 * window, laid over everything open as a modal `<dialog>` for as long as
 * it is rendered.
 *
 * @remarks
 * As a modal dialog it is over everything open, a dialog the choice was
 * made in too, and all of that is inert until it closes, so nothing else
 * can be asked of the page meanwhile and no key closes it. It takes focus
 * as it opens, and closing gives focus back to what had it.
 */
const ApplyingChoiceStatusOverlay = ({
  retargetedReferrerCount,
}: ApplyingChoiceStatusOverlayProps): JSX.Element => {
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const opened = dialog.current
    if (opened === null) return undefined
    opened.showModal()
    return () => {
      opened.close()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      className={styles['applying-choice-status-overlay']}
      closedby="none"
      onCancel={(event) => {
        event.preventDefault()
      }}
    >
      <p role="status" className={styles['applying-choice-status-overlay__line']}>
        <InlineSpinner />
        {updatingReferencesMessage(retargetedReferrerCount)}
      </p>
    </dialog>
  )
}

export { ApplyingChoiceStatusOverlay }
