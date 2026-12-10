import { InlineSpinner } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { useImportActions } from '../import-actions-context.ts'
import { IMPORTING_LABEL } from '../wording/plan-text.ts'
import styles from './write-button.module.css'

/** What {@link WriteButton} shows and does. */
interface WriteButtonProps {
  /** "Import · 47 new, 2 updated, 65 linked". */
  readonly label: string
  /** Whether Import is held back before its write: a record has no choice, or the files are read again. */
  readonly disabled: boolean
  /** Whether the write is in flight: Import is busy. */
  readonly writeInFlight: boolean
  /** The id of what describes it: the sentence or count before it. */
  readonly descriptionId: string
}

/**
 * The write bar's Import button: asks to write the plan. While the write is
 * in flight it is busy, and shows a spinner and "Importing…" in place of its
 * label.
 */
const WriteButton = ({
  label,
  disabled,
  writeInFlight,
  descriptionId,
}: WriteButtonProps): JSX.Element => {
  const { askToWrite } = useImportActions()
  return (
    <button
      type="button"
      className={`button-2 filled ${styles['write-button']}`}
      aria-busy={writeInFlight}
      disabled={writeInFlight || disabled}
      aria-describedby={descriptionId}
      onClick={askToWrite}
    >
      {writeInFlight ? (
        <>
          <InlineSpinner />
          {IMPORTING_LABEL}
        </>
      ) : (
        label
      )}
    </button>
  )
}

export { WriteButton }
export type { WriteButtonProps }
