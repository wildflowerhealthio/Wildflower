import { type RecordKey, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import {
  type PlanResolution,
  recordReviewOf,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { Option } from 'effect'
import type { JSX } from 'react'

import { CombinedByAnswerLine } from '../../combined-by-answer-line.tsx'
import * as CombinedByAnswer from '../../combined-by-answer.ts'
import { ON_IMPORT_HEADING } from '../../wording/plan-text.ts'
import { useWriteInFlight } from '../../write-in-flight-context.ts'
import { RecordSheetSection } from '../record-sheet-section.tsx'
import { RecordChoiceRadioGroup } from './record-choice-radio-group.tsx'
import styles from './record-choice-section.module.css'

/** What {@link RecordChoiceSection} shows and does. */
interface RecordChoiceSectionProps {
  /** The review the record is read off. */
  readonly review: Review
  /** The record the sheet is open for, as `review` resolves it. */
  readonly resolved: PlanResolution.ResolvedRecord
  /** Called with the record's own key: opens the record picker the sheet shows. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
  /** Close the sheet and go to the card under the given DOM id. */
  readonly onGoToCard: (domId: string) => void
}

/**
 * The **On import** of a record's sheet: its choice
 * (`RecordChoiceRadioGroup`), from what the review says of the record
 * (`recordReviewOf`); or, for a record a same-person question's answer combines,
 * whom it is combined into and a link to the question's card (`CombinedByAnswerLine`).
 */
const RecordChoiceSection = ({
  review,
  resolved,
  openExistingRecordPicker,
  onGoToCard,
}: RecordChoiceSectionProps): JSX.Element => {
  const writeInFlight = useWriteInFlight()
  return (
    <RecordSheetSection heading={ON_IMPORT_HEADING}>
      {CombinedByAnswer.ifCombined(review, RecordKeyed.keyOf(resolved)).pipe(
        Option.map((combinedByAnswer) => (
          <fieldset
            key="combined"
            disabled={writeInFlight}
            className={styles['record-choice-section__combined']}
          >
            <CombinedByAnswerLine
              combinedByAnswer={combinedByAnswer}
              isBelowCard={false}
              onGoToCard={onGoToCard}
            />
          </fieldset>
        )),
        Option.getOrElse(() => (
          <RecordChoiceRadioGroup
            now={review.readAt}
            recordReview={recordReviewOf(review, resolved)}
            openExistingRecordPicker={openExistingRecordPicker}
          />
        ))
      )}
    </RecordSheetSection>
  )
}

export { RecordChoiceSection }
