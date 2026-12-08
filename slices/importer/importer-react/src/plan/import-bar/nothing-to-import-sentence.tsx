import { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import type { JSX } from 'react'

import { NO_RECORDS_READ_SENTENCE, NOTHING_TO_IMPORT_SENTENCE } from '../wording/plan-text.ts'
import styles from './nothing-to-import-sentence.module.css'

/** What {@link NothingToImportSentence} says. */
interface NothingToImportSentenceProps {
  /** The plan's counts: none read, or nothing to write. */
  readonly overall: PlanTotals.Counts
}

/** The import bar while nothing would be written: that no record was read, or that there is nothing to import. */
const NothingToImportSentence = ({ overall }: NothingToImportSentenceProps): JSX.Element => (
  <p role="status" className={styles['nothing-to-import-sentence']}>
    {PlanTotals.recordsOf(overall) === 0 ? NO_RECORDS_READ_SENTENCE : NOTHING_TO_IMPORT_SENTENCE}
  </p>
)

export { NothingToImportSentence }
export type { NothingToImportSentenceProps }
