import type { BatchAsRead, PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import type { DateTime } from 'effect'
import type { JSX } from 'react'

import { MergedRecordsList } from '../../merged-records-list.tsx'
import { MERGED_INTO_THIS_HEADING } from '../../wording/plan-text.ts'
import { RecordSheetSection } from '../record-sheet-section.tsx'

/** What {@link MergedRecordsSection} shows and does. */
interface MergedRecordsSectionProps {
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.Zoned
  /** The batch as read, whose file sets say which file each merged record is from. */
  readonly batch: Pick<BatchAsRead, 'fileSets'>
  /** The entries of the records merged into the sheet's record (`RecordReview`'s `entriesMergedIntoIt`). */
  readonly entriesMergedIntoIt: readonly PlanEntry.Type[]
}

/**
 * The **Merged into this record** of a kept record's sheet: the records
 * merged into it (`MergedRecordsList`). Nothing for a record none is
 * merged into.
 */
const MergedRecordsSection = ({
  now,
  batch,
  entriesMergedIntoIt,
}: MergedRecordsSectionProps): JSX.Element | null =>
  entriesMergedIntoIt.length === 0 ? null : (
    <RecordSheetSection heading={MERGED_INTO_THIS_HEADING}>
      <MergedRecordsList now={now} fileSets={batch.fileSets} entries={entriesMergedIntoIt} />
    </RecordSheetSection>
  )

export { MergedRecordsSection }
