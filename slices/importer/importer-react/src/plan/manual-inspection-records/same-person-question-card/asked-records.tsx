import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
// oxlint-disable import/max-dependencies -- the answer is made here, of the question's reading, the combine dialog's lines, warning and second step, and the import's actions
import {
  ImportPlan,
  IncomingResource,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
  SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import {
  applySamePersonAnswer,
  CombinedRecords,
  planToAnswerOn,
  type Review,
  recordsToCombineOf,
  type SamePersonAnswer,
} from '@wildflowerhealthio/importer-core/review'
import { cn, useFallbackFocusOnUnmount } from '@wildflowerhealthio/react-kitchen-sink'
import { Notice, widestLabel } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, Either, Option } from 'effect'
import { type JSX, type RefObject, useMemo, useRef, useState } from 'react'

import type { IncomingRecordsCombination } from '../../../use-import-machine.ts'
import { CombineRecordsDialog } from '../../combine-records-dialog/combine-records-dialog.tsx'
import { DifferentEntitiesNotice } from '../../combine-records-dialog/different-entities-notice.tsx'
import {
  type DifferentEntities,
  differentEntitiesTickedOf,
} from '../../combine-records-dialog/different-entities-ticked.ts'
import { RecordToTick } from '../../combine-records-dialog/record-to-tick.tsx'
import { useImportActions } from '../../import-actions-context.ts'
import { recordKeyText } from '../../manual-inspection-record-card-ids.ts'
import * as CombinedRecordText from '../../wording/combined-record-text.ts'
import {
  CHECK_COMBINED_RECORD_LABEL,
  TICK_TWO_OR_MORE_LABEL,
  whereRecordGoesNowText,
} from '../../wording/plan-text.ts'
import { existingRecordSubtitleIfAny, existingRecordTitleOf } from '../../wording/row-text.ts'
import {
  ALSO_ASKED_ON_ITS_OWN_LINE,
  type AnswerRefused,
  answerRefusedText,
  CANNOT_BE_TICKED_LINE,
  KEEP_SEPARATE_LABEL,
  leftUntickedLine,
  existingRecordToUseLabel,
} from '../../wording/same-person-question-text.ts'
import { useWriteInFlight } from '../../write-in-flight-context.ts'
import {
  answerRefusedOf,
  canBeTicked,
  differencesOf,
  isDecidedByQuestion,
  type Question,
  type RecordAskedAbout,
  type SharedNumberOfTwo,
  whyListedOf,
} from './question-reading.ts'
import styles from './asked-records.module.css'

/** What {@link AskedRecords} asks about, and where its answer goes. */
interface AskedRecordsProps {
  readonly review: Review
  readonly question: Question
  /** The question's records the card asks about, one at least. */
  readonly asked: readonly RecordAskedAbout[]
  /** Those of them presumed one, which are ticked when it comes. */
  readonly tickedAtFirst: readonly RecordKey.Type[]
  /** The two records of each warning the card already shows, which the warning for the ticked records leaves out. */
  readonly sharedNumbers: readonly SharedNumberOfTwo[]
  /** The DOM id of the card's title, which names the checkboxes' group. */
  readonly labelledBy: string
  /** Where focus goes when the answer takes these records away: the card's title. */
  readonly fallbackFocus: RefObject<HTMLElement | null>
}

/** The label of the button that uses `existing`, one of `offered`: what tells people of one name apart is in it when several are offered. */
const labelOfExistingOffered = (
  { readAt }: Pick<Review, 'readAt'>,
  existing: FhirResourceWithId,
  offered: readonly FhirResourceWithId[]
): string => {
  const title = existingRecordTitleOf(readAt, existing)
  const detail =
    offered.length > 1 ? existingRecordSubtitleIfAny(readAt, existing) : Option.none<string>()
  return existingRecordToUseLabel([title, ...Option.toArray(detail)].join(', '))
}

/**
 * The records of a same-person question that wait for its answer, a checkbox
 * each as the combine dialog lists them (`RecordToTick`), with why each is
 * listed; the warning that ticked records say they are different people;
 * what becomes of those left unticked; then the ways to answer:
 *
 * - **Keep separate** saves each record still waiting as a new record.
 * - **Use the existing record …**, for each existing record another of the
 *   question goes to, picks it for each ticked record.
 * - **Check the combined record**, once two are ticked, opens the combine
 *   dialog at its second step (`startsAtCombinedRecord`) on the plan the
 *   answer is made on (`planToAnswerOn`), with what was said of the ticked
 *   records taken back; its Combine answers the question, and Cancel comes
 *   back here with nothing changed. It is not there when fewer than two of
 *   the records can be ticked.
 *
 * The last two also save as new the records left unticked that the answer
 * covers (`SamePersonQuestion.savedAsNewBesideTicked`). An answer the plan
 * refuses (`applySamePersonAnswer`) is not sent: why is said over the
 * buttons until the ticks change. Everything is disabled while the write is
 * in flight.
 */
const AskedRecords = ({
  review,
  question,
  asked,
  tickedAtFirst,
  sharedNumbers,
  labelledBy,
  fallbackFocus,
}: AskedRecordsProps): JSX.Element => {
  const { plan } = review
  const { answerSamePersonQuestion, pickExistingRecord } = useImportActions()
  const writeInFlight = useWriteInFlight()
  const [tickedKeys, setTickedKeys] = useState(tickedAtFirst)
  const [isChecking, setChecking] = useState(false)
  const [refused, setRefused] = useState<Option.Option<AnswerRefused>>(Option.none())
  const rootRef = useRef<HTMLDivElement>(null)
  useFallbackFocusOnUnmount({ element: rootRef, fallbackFocus })
  const resourceType = IncomingResource.resourceTypeOf(question.records[0].entry)
  const savedAsNew = SamePersonQuestion.savedAsNewBesideTicked(plan, question, tickedKeys)
  const leftWaiting = SamePersonQuestion.stillUndecidedOf(plan, question).filter(
    (entry) =>
      ![...tickedKeys, ...savedAsNew].some((settled) => RecordKeyed.sameKey(entry, settled))
  ).length
  const canCombine = asked.filter(canBeTicked).length >= 2
  const { existingRecordsOffered } = question
  const isWarnedOfAlready = ({ record, other }: DifferentEntities): boolean =>
    sharedNumbers.some((pair) =>
      [record, other].every((entry) =>
        pair.some((warnedOf) => RecordKeyed.sameKey(warnedOf.entry, entry))
      )
    )
  const planAnsweredOn = useMemo(
    () => planToAnswerOn(plan, question, tickedKeys),
    [plan, question, tickedKeys]
  )
  const recordsToCombine = recordsToCombineOf(planAnsweredOn, tickedKeys)
  const differentEntities = recordsToCombine.pipe(
    Option.flatMap((ticked) => differentEntitiesTickedOf(planAnsweredOn, ticked)),
    Option.map((pairs) => pairs.filter((pair) => !isWarnedOfAlready(pair))),
    Option.filter(Arr.isNonEmptyArray)
  )

  /** Why the plan refuses `answer`, as the card says it; `None` when it takes it. */
  const refusalOf = (answer: SamePersonAnswer): Option.Option<AnswerRefused> =>
    Either.getLeft(applySamePersonAnswer(plan, answer)).pipe(
      Option.map((refusal) => answerRefusedOf(review, refusal))
    )
  const answerUnlessRefused = (answer: SamePersonAnswer): void => {
    const refusal = refusalOf(answer)
    setRefused(refusal)
    if (Option.isNone(refusal)) void answerSamePersonQuestion(answer)
  }

  const handleToggle = (key: RecordKey.Type): void => {
    setTickedKeys((ticked) =>
      ticked.some((tickedKey) => RecordKeyed.sameKey(tickedKey, key))
        ? ticked.filter((tickedKey) => !RecordKeyed.sameKey(tickedKey, key))
        : [...ticked, key]
    )
    setRefused(Option.none())
  }
  const handleKeepSeparate = (): void => {
    answerUnlessRefused({
      combination: Option.none(),
      savedAsNew: SamePersonQuestion.stillUndecidedOf(plan, question).map(RecordKeyed.keyOf),
    })
  }
  const handleCheck = (): void => {
    const refusal = Option.flatMap(recordsToCombine, (ticked) =>
      refusalOf({
        combination: Option.some({ ...ticked, editOfTerminal: Option.none() }),
        savedAsNew,
      })
    )
    setRefused(refusal)
    setChecking(Option.isNone(refusal))
  }
  const handleCombine = (combination: IncomingRecordsCombination): void => {
    answerUnlessRefused({ combination: Option.some(combination), savedAsNew })
  }
  const handleUseExisting = async (existing: FhirResourceWithId): Promise<void> => {
    for (const key of tickedKeys) {
      // oxlint-disable-next-line no-await-in-loop -- one after another: each may ask first, and a Cancel stops the rest
      if ((await pickExistingRecord(key, existing)) === 'Cancelled') return
    }
    if (savedAsNew.length > 0) {
      answerUnlessRefused({ combination: Option.none(), savedAsNew })
    }
  }

  return (
    <div ref={rootRef} className={styles['asked-records']}>
      <fieldset
        aria-labelledby={labelledBy}
        disabled={writeInFlight}
        className={styles['asked-records__records']}
      >
        {asked.map((record) => {
          const { entry } = record
          const key = RecordKeyed.keyOf(entry)
          const isTickable = canBeTicked(record)
          return (
            <RecordToTick
              key={recordKeyText(key)}
              review={review}
              entry={entry}
              otherConstituents={CombinedRecords.otherConstituentsOf(review.combinedRecords, key)}
              isKept={false}
              whereItGoes={
                isTickable
                  ? Option.none()
                  : Option.some(
                      whereRecordGoesNowText(
                        CombinedRecordText.whereKeptRecordGoesBy(
                          review.readAt,
                          ImportPlan.terminalChoiceOf(plan, entry)
                        )
                      )
                    )
              }
              notes={[
                whyListedOf(review, question, asked, record),
                ...differencesOf(review, asked, tickedAtFirst, record),
                ...(isTickable ? [] : [CANNOT_BE_TICKED_LINE]),
                ...(!isDecidedByQuestion(entry) && RecordReviewed.isAskedOfReviewer(entry)
                  ? [ALSO_ASKED_ON_ITS_OWN_LINE]
                  : []),
              ]}
              isTicked={tickedKeys.some((ticked) => RecordKeyed.sameKey(ticked, key))}
              canBeTicked={isTickable}
              onToggle={() => {
                handleToggle(key)
              }}
            />
          )
        })}
      </fieldset>
      {differentEntities.pipe(
        Option.map((pairs) => (
          <DifferentEntitiesNotice
            key="different-entities"
            review={review}
            differentEntities={pairs}
          />
        )),
        Option.getOrNull
      )}
      {asked.length > 1 ? (
        <p className={styles['asked-records__line']}>
          {leftUntickedLine(tickedKeys.length === 0 ? 0 : leftWaiting, resourceType)}
        </p>
      ) : null}
      {refused.pipe(
        Option.map((refusal) => (
          <Notice key="answer-refused" tone="danger">
            {answerRefusedText(refusal)}
          </Notice>
        )),
        Option.getOrNull
      )}
      <div className={styles['asked-records__buttons']}>
        <button
          type="button"
          className="button-3 outline"
          disabled={writeInFlight}
          onClick={handleKeepSeparate}
        >
          {KEEP_SEPARATE_LABEL}
        </button>
        {existingRecordsOffered.map((existing) => (
          <button
            key={literalReferenceOf(existing)}
            type="button"
            className={cn('button-3', canCombine ? 'outline' : 'filled')}
            disabled={writeInFlight || tickedKeys.length === 0}
            onClick={() => {
              void handleUseExisting(existing)
            }}
          >
            {labelOfExistingOffered(review, existing, existingRecordsOffered)}
          </button>
        ))}
        {canCombine ? (
          <button
            type="button"
            className="button-3 filled"
            disabled={writeInFlight || tickedKeys.length < 2}
            onClick={handleCheck}
            {...widestLabel({ labels: [CHECK_COMBINED_RECORD_LABEL, TICK_TWO_OR_MORE_LABEL] })}
          >
            {tickedKeys.length < 2 ? TICK_TWO_OR_MORE_LABEL : CHECK_COMBINED_RECORD_LABEL}
          </button>
        ) : null}
      </div>
      {isChecking ? (
        <CombineRecordsDialog
          review={review}
          resourceType={resourceType}
          initiallyTickedKeys={tickedKeys}
          startsAtCombinedRecord
          planToCombineIn={planAnsweredOn}
          combineIncomingRecords={handleCombine}
          onClosed={() => {
            setChecking(false)
          }}
        />
      ) : null}
    </div>
  )
}

export { AskedRecords }
