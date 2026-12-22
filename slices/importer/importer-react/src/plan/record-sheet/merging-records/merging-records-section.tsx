import { type RecordKey, RecordReviewed } from '@wildflowerhealthio/importer-core/domain'
import {
  recordReviewOf,
  type PlanResolution,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import type { JSX } from 'react'

import { MergingRecordsList } from '../../merging-records-list.tsx'
import { mergingRecordsHeading } from '../../wording/plan-text.ts'
import { RecordSheetSection } from '../record-sheet-section.tsx'

/** What {@link MergingRecordsSection} shows and does. */
interface MergingRecordsSectionProps {
  /** The review the record is read off. */
  readonly review: Review
  /** The record the sheet is open for, as `review` resolves it. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** Called with the key of the record followed: makes it the sheet's active record. */
  readonly switchActiveRecord: (key: RecordKey.Type) => void
}

/**
 * The records the reviewer merged into the sheet's record, under **Merged
 * into this record**, or, once that is no longer saved as new, how many of
 * them need a decision (`mergingRecordsHeading`). Following one shows it in
 * the sheet. Nothing when none is merged into it.
 */
const MergingRecordsSection = ({
  review,
  resolved,
  switchActiveRecord,
}: MergingRecordsSectionProps): JSX.Element | null => {
  const { entriesMergingIntoIt } = recordReviewOf(review, resolved)
  return entriesMergingIntoIt.length === 0 ? null : (
    <RecordSheetSection
      heading={mergingRecordsHeading({
        isInForce: RecordReviewed.isSavedAsNew(resolved),
        records: entriesMergingIntoIt.length,
      })}
    >
      <MergingRecordsList
        now={review.readAt}
        fileSets={review.fileSets}
        entries={entriesMergingIntoIt}
        onFollow={switchActiveRecord}
      />
    </RecordSheetSection>
  )
}

export { MergingRecordsSection }
