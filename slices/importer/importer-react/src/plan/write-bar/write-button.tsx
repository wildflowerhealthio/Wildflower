import { InlineSpinner } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { useImportActions } from '../import-actions-context.ts'
import { IMPORTING_LABEL } from '../wording/plan-text.ts'
import styles from './write-button.module.css'

/**
 * Whether Import can be pressed: `Ready`, or held back while a record has no
 * choice (`Blocked`) or while the files are read again (`ReadingAgain`).
 */
type WriteReadiness = 'Ready' | 'Blocked' | 'ReadingAgain'

/** What {@link WriteButton} shows and does. */
interface WriteButtonProps {
  /** "Import · 47 new, 2 updated, 65 linked". */
  readonly label: string
  readonly readiness: WriteReadiness
  /** Whether the write is in flight: Import is busy. */
  readonly writeInFlight: boolean
  /** The id of the sentence beside it, which describes it. */
  readonly sentenceId: string
}

/**
 * The write bar's Import button: asks to write the plan. While the write is
 * in flight it is busy, and shows a spinner and "Importing…" in place of its
 * label.
 */
const WriteButton = ({
  label,
  readiness,
  writeInFlight,
  sentenceId,
}: WriteButtonProps): JSX.Element => {
  const { askToWrite } = useImportActions()
  return (
    <button
      type="button"
      className={`button-2 filled ${styles['write-button']}`}
      aria-busy={writeInFlight}
      disabled={writeInFlight || readiness !== 'Ready'}
      aria-describedby={sentenceId}
      onClick={askToWrite}
    >
      {writeInFlight ? <InlineSpinner /> : null}
      {writeInFlight ? IMPORTING_LABEL : label}
    </button>
  )
}

export { WriteButton }
export type { WriteButtonProps, WriteReadiness }
