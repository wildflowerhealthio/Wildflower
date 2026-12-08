import type { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { type JSX, useId } from 'react'

import { importButtonLabel, READING_AGAIN_MESSAGE, readySentence } from '../wording/plan-text.ts'
import { ImportButton } from './import-button.tsx'
import styles from './ready-to-import-action.module.css'

/** What {@link ReadyToImportAction} shows and does. */
interface ReadyToImportActionProps {
  /** The plan's counts, which the sentence and Import say. */
  readonly overall: PlanTotals.Counts
  /** Whether the files are read again under changed settings: Import waits. */
  readonly isReadingAgain: boolean
  /** Whether the write is in flight: Import waits. */
  readonly importInFlight: boolean
}

/**
 * The import bar while the plan can be written: the sentence saying what
 * the write does, or that the files are read again, and Import, which waits
 * while the files are read again or the write is in flight. Below 768px
 * only the part holding Import sticks.
 */
const ReadyToImportAction = ({
  overall,
  isReadingAgain,
  importInFlight,
}: ReadyToImportActionProps): JSX.Element => {
  const sentenceId = useId()
  return (
    <>
      <p id={sentenceId} role="status" className={styles['ready-to-import-action__sentence']}>
        {isReadingAgain ? READING_AGAIN_MESSAGE : readySentence(overall)}
      </p>
      <div className={styles['ready-to-import-action__controls']}>
        <ImportButton
          label={importButtonLabel(overall)}
          disabled={importInFlight || isReadingAgain}
          sentenceId={sentenceId}
        />
      </div>
    </>
  )
}

export { ReadyToImportAction }
export type { ReadyToImportActionProps }
