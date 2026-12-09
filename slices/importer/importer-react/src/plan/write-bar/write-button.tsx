import type { JSX } from 'react'

import { useImportActions } from '../import-actions-context.ts'
import styles from './write-button.module.css'

/** What {@link WriteButton} shows and does. */
interface WriteButtonProps {
  /** "Import · 47 new, 2 updated, 65 linked". */
  readonly label: string
  readonly disabled: boolean
  /** The id of the sentence beside it, which describes it. */
  readonly sentenceId: string
}

/** The write bar's Import button: asks to write the plan. */
const WriteButton = ({ label, disabled, sentenceId }: WriteButtonProps): JSX.Element => {
  const { askToWrite } = useImportActions()
  return (
    <button
      type="button"
      className={`button-2 filled ${styles['write-button']}`}
      disabled={disabled}
      aria-describedby={sentenceId}
      onClick={askToWrite}
    >
      {label}
    </button>
  )
}

export { WriteButton }
export type { WriteButtonProps }
