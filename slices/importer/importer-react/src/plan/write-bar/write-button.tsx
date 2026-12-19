import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { InlineSpinner, widestLabel } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { useImportActions } from '../import-actions-context.ts'
import { IMPORTING_LABEL, WRITE_BUTTON_LABEL } from '../wording/plan-text.ts'
import { useWriteInFlight } from '../write-in-flight-context.ts'
import styles from './write-button.module.css'

/** What {@link WriteButton} shows and does. */
interface WriteButtonProps {
  /** Whether Import is held back before its write: a record has no choice, or the files are read again. */
  readonly disabled: boolean
  /** The id of what describes it: the text before it. */
  readonly descriptionId: string
}

/**
 * The write bar's Import button: asks to write the plan. While the write is
 * in flight it is busy, and shows a spinner and "Importing…" in place of
 * "Import", at the same width.
 */
const WriteButton = ({ disabled, descriptionId }: WriteButtonProps): JSX.Element => {
  const writeInFlight = useWriteInFlight()
  const { askToWrite } = useImportActions()
  return (
    <button
      type="button"
      className={cn('button-2 filled', styles['write-button'])}
      aria-busy={writeInFlight}
      disabled={writeInFlight || disabled}
      aria-describedby={descriptionId}
      onClick={askToWrite}
      {...widestLabel({ labels: [WRITE_BUTTON_LABEL], busyLabel: IMPORTING_LABEL })}
    >
      {writeInFlight ? (
        <>
          <InlineSpinner />
          {IMPORTING_LABEL}
        </>
      ) : (
        WRITE_BUTTON_LABEL
      )}
    </button>
  )
}

export { WriteButton }
