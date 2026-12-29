import {
  type BatchAsRead,
  type PlanEntry,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import type { DateTime } from 'effect'
import type { JSX } from 'react'

import { recordKeyText } from './manual-inspection-record-card-ids.ts'
import * as MergedRecordText from './wording/merged-record-text.ts'
import styles from './merged-records-list.module.css'

/** What {@link MergedRecordsList} lists. */
interface MergedRecordsListProps {
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.Zoned
  /** The file sets of the batch, whose titles say which file each record is from. */
  readonly fileSets: BatchAsRead['fileSets']
  /** The entries of the records merged into the kept record (`RecordReview`'s `entriesMergedIntoIt`). */
  readonly entries: readonly PlanEntry.Type[]
}

/**
 * The records merged into a kept record, on its card and in its sheet:
 * each its name and the file it is from. A record is taken out of the merge
 * by any other choice on it, on its own row, card or sheet.
 */
const MergedRecordsList = ({ now, fileSets, entries }: MergedRecordsListProps): JSX.Element => (
  <ul className={styles['merged-records-list']}>
    {entries.map((entry) => (
      <li key={recordKeyText(RecordKeyed.keyOf(entry))}>
        {MergedRecordText.recordFromFileOf(now, { fileSets }, entry)}
      </li>
    ))}
  </ul>
)

export { MergedRecordsList }
