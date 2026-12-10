import { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import type { JSX } from 'react'

import { NO_RECORDS_READ_SENTENCE, NOTHING_TO_WRITE_SENTENCE } from '../wording/plan-text.ts'
import styles from './nothing-to-write-sentence.module.css'

/** What {@link NothingToWriteSentence} says. */
interface NothingToWriteSentenceProps {
  /** The plan's counts: none read, or nothing to write. */
  readonly overall: PlanTotals.Counts
}

/** In place of the write bar while nothing would be written: that no record was read, or that there is nothing to import. */
const NothingToWriteSentence = ({ overall }: NothingToWriteSentenceProps): JSX.Element => (
  <p role="status" className={styles['nothing-to-write-sentence']}>
    {PlanTotals.recordsOf(overall) === 0 ? NO_RECORDS_READ_SENTENCE : NOTHING_TO_WRITE_SENTENCE}
  </p>
)

export { NothingToWriteSentence }
export type { NothingToWriteSentenceProps }
