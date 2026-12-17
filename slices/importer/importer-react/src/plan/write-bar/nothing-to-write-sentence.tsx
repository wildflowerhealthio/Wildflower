import { PlanTotals } from '@wildflowerhealthio/importer-core/review'
import { Match } from 'effect'
import type { JSX } from 'react'

import {
  ALL_SAME_AS_EXISTING_SENTENCE,
  NO_RECORDS_READ_SENTENCE,
  NONE_NEW_OR_UPDATED_SENTENCE,
} from '../wording/plan-text.ts'
import styles from './nothing-to-write-sentence.module.css'

/** What {@link NothingToWriteSentence} says. */
interface NothingToWriteSentenceProps {
  /** The plan's counts: none read, or nothing to write. */
  readonly overall: PlanTotals.Counts
}

/**
 * In place of the write bar while nothing would be written, why: no record
 * was read; every record is the same as an existing one (each linked, or
 * not needed by any record written); or no record is new or updated, since
 * some are not added.
 */
const NothingToWriteSentence = ({ overall }: NothingToWriteSentenceProps): JSX.Element => (
  <p role="status" className={styles['nothing-to-write-sentence']}>
    {Match.value(overall).pipe(
      Match.when(
        (counts) => PlanTotals.recordsOf(counts) === 0,
        () => NO_RECORDS_READ_SENTENCE
      ),
      Match.when({ byLabel: { DontAdd: 0 } }, () => ALL_SAME_AS_EXISTING_SENTENCE),
      Match.orElse(() => NONE_NEW_OR_UPDATED_SENTENCE)
    )}
  </p>
)

export { NothingToWriteSentence }
