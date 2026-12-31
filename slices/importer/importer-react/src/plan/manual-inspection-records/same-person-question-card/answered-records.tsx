// oxlint-disable import/max-dependencies -- each record's row reads its lines, chip, sheet and place from the page's shared parts, each a module of its own
import { RecordKeyed, RecordReviewed } from '@wildflowerhealthio/importer-core/domain'
import { CombinedRecords, type Review } from '@wildflowerhealthio/importer-core/review'
import { cn, useFallbackFocusOnUnmount } from '@wildflowerhealthio/react-kitchen-sink'
import { Chip } from '@wildflowerhealthio/react-tundraish'
import type { Array as Arr } from 'effect'
import { type JSX, type RefObject, useRef } from 'react'

import { RecordLine, RecordLines } from '../../combine-records-dialog/record-lines.tsx'
import { useImportActions } from '../../import-actions-context.ts'
import { recordKeyText } from '../../manual-inspection-record-card-ids.ts'
import { useOpenRecordAction } from '../../open-record-action-context.ts'
import { OpenRecordChevron } from '../../open-record-chevron.tsx'
import * as CombinedRecordText from '../../wording/combined-record-text.ts'
import { editChipOf } from '../../wording/plan-text.ts'
import { personDetailIfAny } from '../../wording/row-text.ts'
import { CHANGE_ANSWER_LABEL } from '../../wording/same-person-question-text.ts'
import { useWriteInFlight } from '../../write-in-flight-context.ts'
import type { RecordAskedAbout } from '../who-is-asked-about.ts'
import styles from './answered-records.module.css'

/** What {@link AnsweredRecords} lists and takes back. */
interface AnsweredRecordsProps {
  readonly review: Review
  /** The question's records already decided, one at least. */
  readonly answered: Arr.NonEmptyReadonlyArray<RecordAskedAbout>
  /** The DOM id of the card's title, which names the list and describes Change. */
  readonly labelledBy: string
  /** Where focus goes when Change takes these records away: the card's title. */
  readonly fallbackFocus: RefObject<HTMLElement | null>
}

/**
 * The records of a same-person question already decided, each a button that
 * opens its sheet, with where it goes and, for one others are combined into,
 * the files of them all, since it states what they do, then **Change**, which takes the
 * answer back in one step, so that they are asked about again
 * (`takeBackSamePersonAnswer`). The page asks first when that removes the
 * combined record's JSON or another edit; Cancel leaves the answer as it is.
 */
const AnsweredRecords = ({
  review,
  answered,
  labelledBy,
  fallbackFocus,
}: AnsweredRecordsProps): JSX.Element => {
  const { takeBackSamePersonAnswer } = useImportActions()
  const openRecord = useOpenRecordAction()
  const writeInFlight = useWriteInFlight()
  const changeRef = useRef<HTMLButtonElement>(null)
  useFallbackFocusOnUnmount({ element: changeRef, fallbackFocus })
  const handleChange = (): void => {
    void takeBackSamePersonAnswer(RecordKeyed.keyOf(answered[0].entry))
  }
  return (
    <div className={styles['answered-records']}>
      <ul aria-labelledby={labelledBy} className={styles['answered-records__records']}>
        {answered.map(({ entry }) => {
          const key = RecordKeyed.keyOf(entry)
          const otherConstituents = CombinedRecords.otherConstituentsOf(review.combinedRecords, key)
          return (
            <li key={recordKeyText(key)} className={styles['answered-records__record']}>
              <button
                type="button"
                className={styles['answered-records__open']}
                disabled={writeInFlight}
                onClick={() => {
                  openRecord(key)
                }}
              >
                <RecordLines
                  review={review}
                  entry={entry}
                  otherConstituents={otherConstituents}
                  detailIfAny={personDetailIfAny(
                    review.readAt,
                    RecordReviewed.reviewedResourceOf(entry)
                  )}
                  chip={
                    RecordReviewed.isEdited(entry) ? (
                      <Chip>{editChipOf(otherConstituents.length)}</Chip>
                    ) : null
                  }
                >
                  <RecordLine>
                    {CombinedRecordText.whereDecidedRecordGoes(review, entry)}
                  </RecordLine>
                </RecordLines>
                <OpenRecordChevron className={styles['answered-records__chevron']} />
              </button>
            </li>
          )
        })}
      </ul>
      <button
        ref={changeRef}
        type="button"
        aria-describedby={labelledBy}
        className={cn('button-3 outline', styles['answered-records__change'])}
        disabled={writeInFlight}
        onClick={handleChange}
      >
        {CHANGE_ANSWER_LABEL}
      </button>
    </div>
  )
}

export { AnsweredRecords }
