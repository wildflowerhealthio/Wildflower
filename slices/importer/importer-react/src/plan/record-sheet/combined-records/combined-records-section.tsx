import type { BatchAsRead, PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import type { DateTime } from 'effect'
import type { JSX } from 'react'

import { CombinedRecordsList } from '../../combined-records-list.tsx'
import { COMBINED_INTO_THIS_HEADING } from '../../wording/plan-text.ts'
import { RecordSheetSection } from '../record-sheet-section.tsx'

/** What {@link CombinedRecordsSection} shows and does. */
interface CombinedRecordsSectionProps {
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.Zoned
  /** The batch as read, whose file sets say which file each combined record is from. */
  readonly batch: Pick<BatchAsRead, 'fileSets'>
  /** The entries of the records combined with the sheet's record (`RecordReview`'s `otherConstituents`). */
  readonly otherConstituents: readonly PlanEntry.Type[]
}

/**
 * The **Combined into this record** of a kept record's sheet: the records
 * combined with it (`CombinedRecordsList`). Nothing for a record none is
 * combined into.
 */
const CombinedRecordsSection = ({
  now,
  batch,
  otherConstituents,
}: CombinedRecordsSectionProps): JSX.Element | null =>
  otherConstituents.length === 0 ? null : (
    <RecordSheetSection heading={COMBINED_INTO_THIS_HEADING}>
      <CombinedRecordsList now={now} fileSets={batch.fileSets} entries={otherConstituents} />
    </RecordSheetSection>
  )

export { CombinedRecordsSection }
