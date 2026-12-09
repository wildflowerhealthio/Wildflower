import { InlineSpinner } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { useImportActions } from '../import-actions-context.ts'
import { IMPORTING_LABEL } from '../wording/plan-text.ts'
import styles from './write-button.module.css'

/** What {@link WriteButton} shows and does. */
interface WriteButtonProps {
  /** "Import · 47 new, 2 updated, 65 linked". */
  readonly label: string
  /** Whether Import waits on something other than its write: a record with no choice, or the files read again. */
  readonly disabled: boolean
  /** Whether the write is in flight: Import is busy. */
  readonly writeInFlight: boolean
  /** The id of the sentence beside it, which describes it. */
  readonly sentenceId: string
}

/**
 * The write bar's Import button, which asks to write the plan, in the box
 * that holds it: below 768px that box is the only part of the bar that
 * sticks. While the write is in flight the button is busy, and shows a
 * spinner and "Importing…" in place of its label.
 */
const WriteButton = ({
  label,
  disabled,
  writeInFlight,
  sentenceId,
}: WriteButtonProps): JSX.Element => {
  const { askToWrite } = useImportActions()
  return (
    <div className={styles['write-button']}>
      <button
        type="button"
        className={`button-2 filled ${styles['write-button__button']}`}
        aria-busy={writeInFlight}
        disabled={writeInFlight || disabled}
        aria-describedby={sentenceId}
        onClick={askToWrite}
      >
        {writeInFlight ? <InlineSpinner /> : null}
        {writeInFlight ? IMPORTING_LABEL : label}
      </button>
    </div>
  )
}

export { WriteButton }
export type { WriteButtonProps }
