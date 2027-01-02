import { OnePerRecord, RecordReviewed, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { recordReviewOf, type Review } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'
import { type JSX, useRef } from 'react'

import { ExistingPicker } from '../existing-picker/existing-picker.tsx'
import { useExistingRecordPicking } from '../existing-picker/use-existing-record-picking.ts'
import {
  manualInspectionRecordCardDomId,
  recordKeyText,
  samePersonQuestionCardDomId,
} from '../manual-inspection-record-card-ids.ts'
import { NEEDS_A_DECISION_HEADING, NEEDS_A_DECISION_LINE } from '../wording/plan-text.ts'
import * as ReasonTag from '../wording/reason-tag.ts'
import * as RecordText from '../wording/record-text.ts'
import { ManualInspectionRecordCard } from './manual-inspection-record-card/manual-inspection-record-card.tsx'
import { SamePersonQuestionCard } from './same-person-question-card/same-person-question-card.tsx'
import styles from './manual-inspection-records.module.css'

/** What {@link ManualInspectionRecords} shows and does. */
interface ManualInspectionRecordsProps {
  readonly review: Review
}

/**
 * What needs a decision, under its heading: a card for each same-person
 * question (`SamePersonQuestionCard`), then why the other records are asked
 * about and one card each, in plan order; nothing when nothing needs one.
 * Each card is given what the review says of its record (`recordReviewOf`),
 * narrowed to a record that needs a decision (`ReasonTag.isAskedRecordReview`).
 * A record stays listed once it is decided: both read its suggestion.
 * The list holds which of its records the record picker is open
 * for, and shows the picker after its cards (`useExistingRecordPicking`),
 * which it asks before it shows nothing, so a record that stops needing a
 * decision closes its picker for good.
 */
const ManualInspectionRecords = ({ review }: ManualInspectionRecordsProps): JSX.Element | null => {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const entriesNeedingDecision = review.plan.entries.filter(RecordReviewed.isAskedOfReviewer)
  const { openExistingRecordPicker, existingRecordPicker } = useExistingRecordPicking(
    headingRef,
    review.readAt,
    review,
    review.plan,
    entriesNeedingDecision
  )
  const { samePersonQuestions } = review.plan
  if (entriesNeedingDecision.length === 0 && samePersonQuestions.length === 0) return null
  const whyAsked =
    entriesNeedingDecision.length === 0 ? null : (
      <p className={styles['manual-inspection-records__line']}>{NEEDS_A_DECISION_LINE}</p>
    )
  return (
    <section aria-label={NEEDS_A_DECISION_HEADING} className={styles['manual-inspection-records']}>
      <div className={styles['manual-inspection-records__heading']}>
        <h2 ref={headingRef} tabIndex={-1} className={styles['manual-inspection-records__title']}>
          {NEEDS_A_DECISION_HEADING}
        </h2>
        {samePersonQuestions.length === 0 ? whyAsked : null}
      </div>
      {samePersonQuestions.map((questionInPlan, index) => (
        <SamePersonQuestionCard
          // By its first record, so what the card holds follows its question when a read again reorders them.
          key={Arr.head(questionInPlan.question.recordKeys).pipe(
            Option.map(recordKeyText),
            Option.getOrElse(() => samePersonQuestionCardDomId(index))
          )}
          review={review}
          questionInPlan={questionInPlan}
          domId={samePersonQuestionCardDomId(index)}
        />
      ))}
      {samePersonQuestions.length === 0 ? null : whyAsked}
      {OnePerRecord.inOrder(review.resolution).map((resolved, index) => {
        const recordReview = recordReviewOf(review, resolved)
        return ReasonTag.isAskedRecordReview(recordReview) ? (
          <ManualInspectionRecordCard
            key={recordKeyText(RecordKeyed.keyOf(resolved))}
            recordReview={recordReview}
            now={review.readAt}
            fileTitle={RecordText.fileTitleOf(review, resolved)}
            domId={manualInspectionRecordCardDomId(index)}
            openExistingRecordPicker={openExistingRecordPicker}
          />
        ) : null
      })}
      {existingRecordPicker.pipe(
        Option.map((pickerProps) => <ExistingPicker key="existing-picker" {...pickerProps} />),
        Option.getOrNull
      )}
    </section>
  )
}

export { ManualInspectionRecords }
