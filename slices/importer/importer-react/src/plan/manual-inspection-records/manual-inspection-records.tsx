import { PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import { recordReviewOf, type Review } from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import { type JSX, useRef } from 'react'

import { ExistingPicker } from '../existing-picker/existing-picker.tsx'
import { useExistingRecordPicking } from '../existing-picker/use-existing-record-picking.ts'
import {
  manualInspectionRecordCardDomId,
  recordKeyText,
} from '../manual-inspection-record-card-ids.ts'
import { NEEDS_A_DECISION_HEADING, NEEDS_A_DECISION_LINE } from '../wording/plan-text.ts'
import * as RecordText from '../wording/record-text.ts'
import { ManualInspectionRecordCard } from './manual-inspection-record-card/manual-inspection-record-card.tsx'
import styles from './manual-inspection-records.module.css'

/** What {@link ManualInspectionRecords} shows and does. */
interface ManualInspectionRecordsProps {
  readonly review: Review
  /** Whether the write is in flight: no choice can be made until it settles. */
  readonly writeInFlight: boolean
}

/**
 * The records that need a decision, one card each in plan order, under the
 * heading and why they are asked about; nothing when no record needs one.
 * Each card is given what the review says of its record (`recordReviewOf`).
 * A record stays listed once it is decided: `PlanEntry.needsDecision` reads
 * its suggestion.
 * The list holds which of its records the existing-record picker is open
 * for, and shows the picker after its cards (`useExistingRecordPicking`),
 * which it asks before it shows nothing, so a record that stops needing a
 * decision closes its picker for good.
 */
const ManualInspectionRecords = ({
  review,
  writeInFlight,
}: ManualInspectionRecordsProps): JSX.Element | null => {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const entriesNeedingDecision = review.plan.entries.filter(PlanEntry.needsDecision)
  const { openExistingRecordPicker, existingRecordPicker } = useExistingRecordPicking(
    headingRef,
    review.readAt,
    review,
    review.plan,
    entriesNeedingDecision
  )
  if (entriesNeedingDecision.length === 0) return null
  return (
    <section aria-label={NEEDS_A_DECISION_HEADING} className={styles['manual-inspection-records']}>
      <div className={styles['manual-inspection-records__heading']}>
        <h2 ref={headingRef} tabIndex={-1} className={styles['manual-inspection-records__title']}>
          {NEEDS_A_DECISION_HEADING}
        </h2>
        <p className={styles['manual-inspection-records__line']}>{NEEDS_A_DECISION_LINE}</p>
      </div>
      {review.resolution.map((resolved, index) =>
        PlanEntry.needsDecision(resolved.entry) ? (
          <ManualInspectionRecordCard
            key={recordKeyText(resolved.entry.record.key)}
            recordReview={recordReviewOf(review, resolved)}
            now={review.readAt}
            fileTitle={RecordText.fileTitleOf(review, resolved.entry.record)}
            domId={manualInspectionRecordCardDomId(index)}
            writeInFlight={writeInFlight}
            openExistingRecordPicker={openExistingRecordPicker}
          />
        ) : null
      )}
      {existingRecordPicker.pipe(
        Option.map((pickerProps) => <ExistingPicker key="existing-picker" {...pickerProps} />),
        Option.getOrNull
      )}
    </section>
  )
}

export { ManualInspectionRecords }
export type { ManualInspectionRecordsProps }
