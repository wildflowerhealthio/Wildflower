import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import type { PlanResolution, Review } from '@wildflowerhealthio/importer-core/review'
import type { JSX } from 'react'

import { ON_IMPORT_HEADING } from '../../wording/plan-text.ts'
import { RecordSheetSection } from '../record-sheet-section.tsx'
import { RecordChoiceRadioGroup } from './record-choice-radio-group.tsx'
import { useRecordChoiceFacts } from './use-record-choice-facts.ts'

/** What {@link RecordChoiceSection} shows and does. */
interface RecordChoiceSectionProps {
  /** The review the record is read off. */
  readonly review: Review
  /** The record the sheet is open for, as `review` resolves it. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** The record's title in a sentence, which its referrers show it by. */
  readonly title: string
  /** Whether the write is in flight: no choice can be made until it settles. */
  readonly importInFlight: boolean
  /** Called with the record's own key: opens the existing-record picker the sheet shows. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
}

/**
 * The **On import** of a record's sheet: its choice
 * (`RecordChoiceRadioGroup`), read off the review (`recordChoiceFactsOf`).
 */
const RecordChoiceSection = ({
  review,
  resolved,
  title,
  importInFlight,
  openExistingRecordPicker,
}: RecordChoiceSectionProps): JSX.Element => {
  const recordChoiceFacts = useRecordChoiceFacts(review, resolved)
  return (
    <RecordSheetSection heading={ON_IMPORT_HEADING}>
      <RecordChoiceRadioGroup
        now={review.readAt}
        entry={resolved.entry}
        title={title}
        {...recordChoiceFacts}
        importInFlight={importInFlight}
        openExistingRecordPicker={openExistingRecordPicker}
      />
    </RecordSheetSection>
  )
}

export { RecordChoiceSection }
export type { RecordChoiceSectionProps }
