import {
  type BatchAsRead,
  type PlanEntry,
  type RecordKey,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import type { DateTime } from 'effect'
import type { JSX } from 'react'

import { recordKeyText } from './record-dom-id.ts'
import { recordFromFileText } from './wording/plan-text.ts'
import * as RecordText from './wording/record-text.ts'
import { rowTitleOf } from './wording/row-text.ts'
import styles from './merging-records-list.module.css'

/** What {@link MergingRecordsList} lists and does. */
interface MergingRecordsListProps {
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.Zoned
  /** The file sets of the batch, whose titles say which file each record is from. */
  readonly fileSets: BatchAsRead['fileSets']
  /** The entries whose choice merges their record into one record (`RecordReview`'s `entriesMergingIntoIt`). */
  readonly entries: readonly PlanEntry.Type[]
  /** Called with the key of the record followed. */
  readonly onFollow: (key: RecordKey.Type) => void
}

/**
 * The records whose choice merges them into one record, on that one's card
 * and in its sheet: each its name and the file it is from, a button that
 * follows it.
 */
const MergingRecordsList = ({
  now,
  fileSets,
  entries,
  onFollow,
}: MergingRecordsListProps): JSX.Element => (
  <ul className={styles['merging-records-list']}>
    {entries.map((entry) => {
      const key = RecordKeyed.keyOf(entry)
      return (
        <li key={recordKeyText(key)}>
          <LinkButton
            onClick={() => {
              onFollow(key)
            }}
          >
            {recordFromFileText({
              title: rowTitleOf(now, entry),
              fileTitle: RecordText.fileTitleOf({ fileSets }, entry),
            })}
          </LinkButton>
        </li>
      )
    })}
  </ul>
)

export { MergingRecordsList }
