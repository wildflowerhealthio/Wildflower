import {
  type BatchAsRead,
  type PlanEntry,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import type { DateTime } from 'effect'
import type { JSX } from 'react'

import { recordKeyText } from './manual-inspection-record-card-ids.ts'
import * as CombinedRecordText from './wording/combined-record-text.ts'
import styles from './combined-records-list.module.css'

/** What {@link CombinedRecordsList} lists. */
interface CombinedRecordsListProps {
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.Zoned
  /** The file sets of the batch, whose titles say which file each record is from. */
  readonly fileSets: BatchAsRead['fileSets']
  /** The entries of the records combined with the kept record (`RecordReview`'s `otherConstituents`). */
  readonly entries: readonly PlanEntry.Type[]
}

/**
 * The records combined with a kept record, on its card and in its sheet:
 * each its name and the file it is from. A record is taken out of the combination
 * by any other choice on it, on its own row, card or sheet.
 */
const CombinedRecordsList = ({ now, fileSets, entries }: CombinedRecordsListProps): JSX.Element => (
  <ul className={styles['combined-records-list']}>
    {entries.map((entry) => (
      <li key={recordKeyText(RecordKeyed.keyOf(entry))}>
        {CombinedRecordText.recordFromFileOf(now, { fileSets }, entry)}
      </li>
    ))}
  </ul>
)

export { CombinedRecordsList }
