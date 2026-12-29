import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import {
  type PlanResolution,
  recordReviewOf,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import type { JSX } from 'react'

import * as MergedRecordText from '../../wording/merged-record-text.ts'
import { ON_IMPORT_HEADING } from '../../wording/plan-text.ts'
import { RecordSheetSection } from '../record-sheet-section.tsx'
import { RecordChoiceRadioGroup } from './record-choice-radio-group.tsx'

/** What {@link RecordChoiceSection} shows and does. */
interface RecordChoiceSectionProps {
  /** The review the record is read off. */
  readonly review: Review
  /** The record the sheet is open for, as `review` resolves it. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** Called with the record's own key: opens the record picker the sheet shows. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
}

/**
 * The **On import** of a record's sheet: its choice
 * (`RecordChoiceRadioGroup`), from what the review says of the record
 * (`recordReviewOf`). For a record merged into another imported record, it
 * says where that record goes with its kept record
 * (`MergedRecordText.mergedIntoTextOf`).
 */
const RecordChoiceSection = ({
  review,
  resolved,
  openExistingRecordPicker,
}: RecordChoiceSectionProps): JSX.Element => {
  const recordReview = recordReviewOf(review, resolved)
  return (
    <RecordSheetSection heading={ON_IMPORT_HEADING}>
      <RecordChoiceRadioGroup
        now={review.readAt}
        recordReview={recordReview}
        openExistingRecordPicker={openExistingRecordPicker}
        mergedInto={Option.map(
          recordReview.prevailingEntryIfMerged,
          (kept) =>
            `${MergedRecordText.mergedIntoTextOf(review.readAt, review, review.plan, kept)}.`
        )}
      />
    </RecordSheetSection>
  )
}

export { RecordChoiceSection }
