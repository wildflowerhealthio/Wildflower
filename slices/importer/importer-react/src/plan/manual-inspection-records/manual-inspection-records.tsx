// oxlint-disable import/max-dependencies -- the section lists its two kinds of card and holds the picker they open, each in a folder of its own
import {
  ImportPlan,
  IncomingResource,
  OnePerRecord,
  type PlanEntry,
  RecordReviewed,
  RecordKeyed,
  SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import { recordReviewOf, type Review } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'
import { createRef, type JSX, type RefObject, useMemo, useRef } from 'react'

import { PEOPLE_TYPES } from '../automatic-choice-records/automatic-choice-record-row/automatic-choice-record-rows.ts'
import { CombineRecordsButton } from '../combine-records-dialog/combine-records-button.tsx'
import { ExistingPicker } from '../existing-picker/existing-picker.tsx'
import { useExistingRecordPicking } from '../existing-picker/use-existing-record-picking.ts'
import {
  manualInspectionRecordCardDomId,
  recordKeyText,
  samePersonQuestionCardDomIdOf,
} from '../manual-inspection-record-card-ids.ts'
import * as CombinedRecordText from '../wording/combined-record-text.ts'
import {
  mayBeOnePersonLine,
  NEEDS_A_DECISION_HEADING,
  NEEDS_A_DECISION_LINE,
} from '../wording/plan-text.ts'
import * as ReasonTag from '../wording/reason-tag.ts'
import * as RecordText from '../wording/record-text.ts'
import { ManualInspectionRecordCard } from './manual-inspection-record-card/manual-inspection-record-card.tsx'
import { SamePersonQuestionCard } from './same-person-question-card/same-person-question-card.tsx'
import { hasCardOfItsOwn } from './who-is-asked-about.ts'
import styles from './manual-inspection-records.module.css'

/** What {@link ManualInspectionRecords} shows and does. */
interface ManualInspectionRecordsProps {
  readonly review: Review
}

/**
 * The records that need a decision, under the heading and why they are asked
 * about: first a card for each question of several that may be one person
 * (`SamePersonQuestionCard`), then a card each, in plan order, for the
 * others. A record that waits for a question has no card of its own, nor
 * one of a question combined into another; one a question lists for its
 * match on the server does, and so does the record others are combined into
 * by hand when the server may hold one of them, until it is saved as new
 * (`hasCardOfItsOwn`). After the cards comes, for a Patient or a
 * Practitioner among them, the link that combines imported records of that
 * type (`CombineRecordsButton`); nothing when no record needs one.
 * Each card is given what the review says of its record (`recordReviewOf`),
 * narrowed to a record that needs a decision (`ReasonTag.isAskedRecordReview`).
 * A record stays listed once it is decided: both read its suggestion.
 * A record's card taken away while it holds focus hands it to the title of
 * the question that asks about its record, which then says where it goes,
 * else to the list's heading.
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
  const questions = useMemo(() => SamePersonQuestion.questionsOf(review.plan), [review.plan])
  const questionKeysText = questions
    .map((question) => recordKeyText(RecordKeyed.keyOf(question.records[0].entry)))
    .join('\n')
  /** The title of each question's card by its first record's key, the same refs while the questions are. */
  const titleRefs = useMemo(
    () =>
      new Map(
        questionKeysText
          .split('\n')
          .map((keyText) => [keyText, createRef<HTMLHeadingElement>()] as const)
      ),
    [questionKeysText]
  )
  /** The title of `question`'s card. */
  const titleRefOf = (question: SamePersonQuestion.Type): RefObject<HTMLHeadingElement | null> =>
    titleRefs.get(recordKeyText(RecordKeyed.keyOf(question.records[0].entry))) ?? headingRef
  /** Where focus goes when the card of `entry`'s record is taken away: the title of the question asking about it, else the list's heading. */
  const fallbackFocusOf = (entry: PlanEntry.Type): RefObject<HTMLElement | null> =>
    SamePersonQuestion.questionAskingAbout(review.plan, RecordKeyed.keyOf(entry)).pipe(
      Option.map(titleRefOf),
      Option.getOrElse((): RefObject<HTMLElement | null> => headingRef)
    )
  const cardsOfTheirOwn = OnePerRecord.inOrder(review.resolution).flatMap((resolved, index) => {
    const recordReview = recordReviewOf(review, resolved)
    return ReasonTag.isAskedRecordReview(recordReview) && hasCardOfItsOwn(review.plan, recordReview)
      ? [{ recordReview, index }]
      : []
  })
  if (entriesNeedingDecision.length === 0) return null
  return (
    <section aria-label={NEEDS_A_DECISION_HEADING} className={styles['manual-inspection-records']}>
      <div className={styles['manual-inspection-records__heading']}>
        <h2 ref={headingRef} tabIndex={-1} className={styles['manual-inspection-records__title']}>
          {NEEDS_A_DECISION_HEADING}
        </h2>
        <p className={styles['manual-inspection-records__line']}>
          {cardsOfTheirOwn.length === 0
            ? mayBeOnePersonLine(ImportPlan.keysToDecide(review.plan).length > 0)
            : NEEDS_A_DECISION_LINE}
        </p>
      </div>
      {questions.map((question) => (
        <SamePersonQuestionCard
          key={recordKeyText(RecordKeyed.keyOf(question.records[0].entry))}
          review={review}
          question={question}
          domId={Option.getOrThrow(samePersonQuestionCardDomIdOf(review.plan, question))}
          titleRef={titleRefOf(question)}
        />
      ))}
      {cardsOfTheirOwn.map(({ recordReview, index }) => (
        <ManualInspectionRecordCard
          key={recordKeyText(RecordKeyed.keyOf(recordReview.entry))}
          recordReview={recordReview}
          now={review.readAt}
          fileTitle={RecordText.fileTitleOf(review, recordReview.entry)}
          fileSets={review.fileSets}
          combinedInto={Option.map(recordReview.terminalEntryIfCombined, (kept) =>
            CombinedRecordText.combinedIntoTextWithWayOutOf(
              review.readAt,
              review,
              review.plan,
              kept
            )
          )}
          domId={manualInspectionRecordCardDomId(index)}
          openExistingRecordPicker={openExistingRecordPicker}
          fallbackFocus={fallbackFocusOf(recordReview.entry)}
        />
      ))}
      {Arr.dedupe(entriesNeedingDecision.map(IncomingResource.resourceTypeOf))
        .filter((resourceType) => PEOPLE_TYPES.includes(resourceType))
        .map((resourceType) => (
          <CombineRecordsButton
            key={resourceType}
            review={review}
            resourceType={resourceType}
            fallbackFocus={headingRef}
          />
        ))}
      {existingRecordPicker.pipe(
        Option.map((pickerProps) => <ExistingPicker key="existing-picker" {...pickerProps} />),
        Option.getOrNull
      )}
    </section>
  )
}

export { ManualInspectionRecords }
