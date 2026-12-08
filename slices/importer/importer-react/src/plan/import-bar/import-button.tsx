import type { JSX } from 'react'

import { useImportActions } from '../import-actions-context.ts'
import styles from './import-button.module.css'

/** What {@link ImportButton} shows and does. */
interface ImportButtonProps {
  /** "Import · 47 new, 2 updated, 65 linked". */
  readonly label: string
  readonly disabled: boolean
  /** The id of the sentence beside it, which describes it. */
  readonly sentenceId: string
}

/** The import bar's Import button: asks to write the plan. */
const ImportButton = ({ label, disabled, sentenceId }: ImportButtonProps): JSX.Element => {
  const { askToImport } = useImportActions()
  return (
    <button
      type="button"
      className={`button-2 filled ${styles['import-button']}`}
      disabled={disabled}
      aria-describedby={sentenceId}
      onClick={askToImport}
    >
      {label}
    </button>
  )
}

export { ImportButton }
export type { ImportButtonProps }
