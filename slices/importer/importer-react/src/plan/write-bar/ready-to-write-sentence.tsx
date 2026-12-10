import type { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import type { JSX } from 'react'

import { READING_AGAIN_MESSAGE, readySentence } from '../wording/plan-text.ts'
import styles from './ready-to-write-sentence.module.css'

/** What {@link ReadyToWriteSentence} says. */
interface ReadyToWriteSentenceProps {
  /** The plan's counts, which the sentence says. */
  readonly overall: PlanTotals.Counts
  /** Whether the files are read again under changed settings, which it says in place of what the write does. */
  readonly isReadingAgain: boolean
  /** Its DOM id: Import, after it, is described by it. */
  readonly sentenceId: string
}

/**
 * The write bar's sentence while the plan can be written: what the write
 * does, or that the files are read again.
 */
const ReadyToWriteSentence = ({
  overall,
  isReadingAgain,
  sentenceId,
}: ReadyToWriteSentenceProps): JSX.Element => (
  <p id={sentenceId} role="status" className={styles['ready-to-write-sentence']}>
    {isReadingAgain ? READING_AGAIN_MESSAGE : readySentence(overall)}
  </p>
)

export { ReadyToWriteSentence }
export type { ReadyToWriteSentenceProps }
