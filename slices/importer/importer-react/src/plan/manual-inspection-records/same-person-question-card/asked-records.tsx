import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
// oxlint-disable import/max-dependencies -- the answer is made here, of who is asked about and why, the combine dialog's lines, warning and second step, and the import's actions
import {
  ImportPlan,
  IncomingResource,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
  SamePersonQuestion,
} from '@wildflowerhealthio/importer-core/domain'
import {
  answerRefusalOf,
  applySamePersonAnswer,
  CombinedRecords,
  type CombineRefusal,
  OnePerson,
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
  answerRefusedText,
  CANNOT_BE_TICKED_LINE,
  DECIDED_ON_ITS_OWN_CARD_LINE,
  DECIDED_WITH_RECORD_COMBINED_INTO_LINE,
  existingRecordToUseLabel,
  KEEP_SEPARATE_LABEL,
  leftUntickedLine,
} from '../../wording/same-person-question-text.ts'
import { useWriteInFlight } from '../../write-in-flight-context.ts'
import {
  goesToExistingByIdentifier,
  type Question,
  type RecordAskedAbout,
  type RecordsOnCard,
} from '../who-is-asked-about.ts'
import { namedInCard } from './names-on-card.ts'
import type { SharedIdentifierOfTwo } from './shared-identifier-warning.ts'
import { differencesOf, whyListedOf } from './why-listed.ts'
import styles from './asked-records.module.css'

/** What {@link AskedRecords} asks about, and where its answer goes. */
interface AskedRecordsProps extends Pick<RecordsOnCard, 'askedAbout' | 'listed'> {
  readonly review: Review
  readonly question: Question
  /** Those of `askedAbout` presumed one, which are ticked when it comes. */
  readonly tickedAtFirst: readonly RecordKey.Type[]
  /** The two records of each warning the card already shows, which the warning for the ticked records leaves out. */
  readonly sharedIdentifiers: readonly SharedIdentifierOfTwo[]
  /** The DOM id of the card's title, which names the checkboxes' group. */
  readonly labelledBy: string
  /** Where focus goes when the answer takes these records away: the card's title. */
  readonly fallbackFocus: RefObject<HTMLElement | null>
}

/** How the card names `existing`, one of `offered`, on its button and in what is said of it: what tells people of one name apart is in it when several are offered. */
const nameOfExistingOffered = (
  { readAt }: Pick<Review, 'readAt'>,
  existing: FhirResourceWithId,
  offered: readonly FhirResourceWithId[]
): string => {
  const title = existingRecordTitleOf(readAt, existing)
  const detail =
    offered.length > 1 ? existingRecordSubtitleIfAny(readAt, existing) : Option.none<string>()
  return [title, ...Option.toArray(detail)].join(', ')
}

/**
 * Whether combining the records under `ticked` as the answer, on
 * `planAnsweredOn` (`planToAnswerOn`), leaves the record they are combined
 * into undecided in `plan` once answered (`applySamePersonAnswer`): a
 * record combined into one of them by hand may be a server record the card
 * did not offer, which is then asked on the kept record's own card.
 */
const isLeftToDecideWhenCombined = (
  plan: ImportPlan.Type,
  planAnsweredOn: ImportPlan.Type,
  ticked: readonly RecordKey.Type[],
  savedAsNew: readonly RecordKey.Type[]
): boolean =>
  Option.exists(recordsToCombineOf(planAnsweredOn, ticked), (recordsToCombine) => {
    const answered = applySamePersonAnswer(plan, {
      onePerson: Option.some(
        OnePerson.CombinedAsNew({ ...recordsToCombine, editOfTerminal: Option.none() })
      ),
      savedAsNew,
    })
    return Option.exists(Either.getRight(answered), (answeredPlan) =>
      Option.exists(ImportPlan.get(answeredPlan, recordsToCombine.terminal), (kept) =>
        ImportPlan.isUndecided(answeredPlan, kept)
      )
    )
  })

/** An existing record the card offers: how it is named, and the answer that puts the ticked records into it, when there is one, with why it is refused, when it is, and that in words. */
interface ExistingOffered {
  readonly existing: FhirResourceWithId
  readonly name: string
  readonly answer: Option.Option<SamePersonAnswer>
  readonly refusal: Option.Option<CombineRefusal>
  readonly refusalText: Option.Option<string>
}

/**
 * The records of a same-person question listed while it is open, a checkbox
 * each as the combine dialog lists them (`RecordToTick`), with why each is
 * listed. Those the plan still asks about can be ticked, but for one that
 * goes to an existing record by its identifier; one decided elsewhere, by
 * its identifier, on its own card, or combined into a record outside the
 * question, says where it goes and cannot be ticked. Then the warning that
 * ticked records say they are different people; what becomes of those left unticked; why an answer into an
 * existing record is refused, when one is; then the ways to answer, each
 * one `SamePersonAnswered`:
 *
 * - **Keep separate** saves each record still waiting as a new record.
 * - **Use the existing record …**, for each existing record the question
 *   offers as the choices stand
 *   (`SamePersonQuestion.existingRecordsStillOfferedOf`), so none a record
 *   decided on its own card said it is not, puts every ticked record into it
 *   (`OnePerson.IntoExistingRecord`). It needs a ticked record with no card
 *   of its own (`SamePersonQuestion.isDecidedByAnswer`): one that has a card
 *   says where it goes there, and ticked alone it is said to be no one else,
 *   which Keep separate says. It is disabled while the answer is refused
 *   (`answerRefusalOf`).
 * - **Check the combined record**, once two are ticked, opens the combine
 *   dialog at its second step as the answer (`asAnswer`), on the plan the
 *   answer is made on (`planToAnswerOn`), with what was said of the ticked
 *   records taken back, which says the combined record is none of the
 *   existing records offered, and is saved as new, or left to decide on its
 *   own card when a record combined into it by hand may be a server record
 *   not offered ({@link isLeftToDecideWhenCombined}); its Combine answers the
 *   question (`OnePerson.CombinedAsNew`), and Cancel comes back here with
 *   nothing changed. It is not there when fewer than two of the records can
 *   be ticked.
 *
 * The last two also save as new the records left unticked that the answer
 * covers (`SamePersonQuestion.savedAsNewBesideTicked`). Everything is
 * disabled while the write is in flight.
 *
 * @remarks
 * Of the answers it can send, only one into an existing record can be
 * refused: a record ticked goes to no existing record by its identifier and
 * none is combined into another, but another record of the import may be
 * the one that existing record is the server's record of
 * (`ExistingRecordTakenByAnother`). The refusal is read off the plan and the
 * ticks as the card renders, never held.
 */
const AskedRecords = ({
  review,
  question,
  askedAbout,
  listed,
  tickedAtFirst,
  sharedIdentifiers,
  labelledBy,
  fallbackFocus,
}: AskedRecordsProps): JSX.Element => {
  const { plan } = review
  const { answerSamePersonQuestion } = useImportActions()
  const writeInFlight = useWriteInFlight()
  const [tickedKeys, setTickedKeys] = useState(tickedAtFirst)
  const [isChecking, setChecking] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  useFallbackFocusOnUnmount({ element: rootRef, fallbackFocus })
  const resourceType = IncomingResource.resourceTypeOf(question.records[0].entry)
  const isTicked = ({ entry }: RecordAskedAbout): boolean =>
    tickedKeys.some((ticked) => RecordKeyed.sameKey(entry, ticked))
  const isAskedAbout = (record: RecordAskedAbout): boolean => askedAbout.includes(record)
  const canBeTicked = (record: RecordAskedAbout): boolean =>
    isAskedAbout(record) && !goesToExistingByIdentifier(record)
  const waiting = SamePersonQuestion.stillUndecidedOf(plan, question)
  const isWaiting = ({ entry }: RecordAskedAbout): boolean =>
    waiting.some((waits) => RecordKeyed.sameKey(waits, entry))
  const savedAsNew = useMemo(
    () => SamePersonQuestion.savedAsNewBesideTicked(plan, question, tickedKeys),
    [plan, question, tickedKeys]
  )
  const askedAboutNext =
    tickedKeys.length === 0
      ? 0
      : waiting.filter(
          (entry) =>
            ![...tickedKeys, ...savedAsNew].some((settled) => RecordKeyed.sameKey(entry, settled))
        ).length
  const leftToOwnCard = askedAbout
    .filter((record) => !isWaiting(record) && !isTicked(record))
    .map((record) => namedInCard(review, listed, record))
  const canCombine = listed.filter(canBeTicked).length >= 2
  const existingRecordsOffered = useMemo(
    () => SamePersonQuestion.existingRecordsStillOfferedOf(plan, question),
    [plan, question]
  )
  const isWarnedOfAlready = ({ record, other }: DifferentEntities): boolean =>
    sharedIdentifiers.some((pair) =>
      [record, other].every((entry) =>
        pair.some((warnedOf) => RecordKeyed.sameKey(warnedOf.entry, entry))
      )
    )
  const planAnsweredOn = useMemo(
    () => planToAnswerOn(plan, question, tickedKeys),
    [plan, question, tickedKeys]
  )
  const isAnyTickedDecidedByAnswer = listed.some(
    (record) => isTicked(record) && SamePersonQuestion.isDecidedByAnswer(record.entry)
  )
  const offered = useMemo(
    (): readonly ExistingOffered[] =>
      existingRecordsOffered.map((existing) => {
        const name = nameOfExistingOffered(review, existing, existingRecordsOffered)
        const answer = Option.liftPredicate(tickedKeys, Arr.isNonEmptyReadonlyArray).pipe(
          Option.filter(() => isAnyTickedDecidedByAnswer),
          Option.map((records): SamePersonAnswer => ({
            onePerson: Option.some(OnePerson.IntoExistingRecord({ records, existing })),
            savedAsNew,
          }))
        )
        const refusal = Option.flatMap(answer, (answered) => answerRefusalOf(plan, answered))
        const refusalText = Option.flatMap(refusal, (refused) =>
          Option.map(ImportPlan.get(plan, refused.record), (entry) =>
            answerRefusedText(refused, {
              record: CombinedRecordText.recordFromFileOf(review.readAt, review, entry),
              existingRecord: name,
            })
          )
        )
        return { existing, name, answer, refusal, refusalText }
      }),
    [review, plan, existingRecordsOffered, tickedKeys, isAnyTickedDecidedByAnswer, savedAsNew]
  )
  const differentEntities = recordsToCombineOf(planAnsweredOn, tickedKeys).pipe(
    Option.flatMap((ticked) => differentEntitiesTickedOf(planAnsweredOn, ticked)),
    Option.map((pairs) => pairs.filter((pair) => !isWarnedOfAlready(pair))),
    Option.filter(Arr.isNonEmptyArray)
  )

  /** What the line of `record` says of it, beside why it is listed: why it cannot be ticked, or that it is asked about on its own card too. */
  const notesOf = (record: RecordAskedAbout): readonly string[] => {
    if (goesToExistingByIdentifier(record)) return [CANNOT_BE_TICKED_LINE]
    if (!isAskedAbout(record)) {
      return [
        RecordReviewed.isCombinedIntoIncoming(record.entry)
          ? DECIDED_WITH_RECORD_COMBINED_INTO_LINE
          : DECIDED_ON_ITS_OWN_CARD_LINE,
      ]
    }
    return !SamePersonQuestion.isDecidedByAnswer(record.entry) &&
      RecordReviewed.isAskedOfReviewer(record.entry)
      ? [ALSO_ASKED_ON_ITS_OWN_LINE]
      : []
  }

  const handleToggle = (key: RecordKey.Type): void => {
    setTickedKeys((ticked) =>
      ticked.some((tickedKey) => RecordKeyed.sameKey(tickedKey, key))
        ? ticked.filter((tickedKey) => !RecordKeyed.sameKey(tickedKey, key))
        : [...ticked, key]
    )
  }
  const handleKeepSeparate = (): void => {
    void answerSamePersonQuestion({
      onePerson: Option.none(),
      savedAsNew: waiting.map(RecordKeyed.keyOf),
    })
  }
  const handleCombine = (combination: IncomingRecordsCombination): void => {
    void answerSamePersonQuestion({
      onePerson: Option.some(OnePerson.CombinedAsNew(combination)),
      savedAsNew,
    })
  }

  return (
    <div ref={rootRef} className={styles['asked-records']}>
      <fieldset
        aria-labelledby={labelledBy}
        disabled={writeInFlight}
        className={styles['asked-records__records']}
      >
        {listed.map((record) => {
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
                      RecordReviewed.isCombinedIntoIncoming(entry)
                        ? CombinedRecordText.whereDecidedRecordGoes(review, entry)
                        : whereRecordGoesNowText(
                            CombinedRecordText.whereKeptRecordGoesBy(
                              review.readAt,
                              ImportPlan.terminalChoiceOf(plan, entry)
                            )
                          )
                    )
              }
              notes={[
                whyListedOf(review, question, listed, record),
                ...differencesOf(review, listed, tickedAtFirst, record),
                ...notesOf(record),
              ]}
              isTicked={isTicked(record)}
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
      {listed.length > 1 ? (
        <p className={styles['asked-records__line']}>
          {leftUntickedLine({ resourceType, askedAboutNext, leftToOwnCard })}
        </p>
      ) : null}
      {offered.flatMap(({ existing, refusalText }) =>
        Option.toArray(refusalText).map((refused) => (
          <Notice key={literalReferenceOf(existing)} tone="warning">
            {refused}
          </Notice>
        ))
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
        {offered.map(({ existing, name, answer, refusal }) => (
          <button
            key={literalReferenceOf(existing)}
            type="button"
            className={cn('button-3', canCombine ? 'outline' : 'filled')}
            disabled={writeInFlight || Option.isNone(answer) || Option.isSome(refusal)}
            onClick={() => {
              if (Option.isSome(answer)) void answerSamePersonQuestion(answer.value)
            }}
          >
            {existingRecordToUseLabel(name)}
          </button>
        ))}
        {canCombine ? (
          <button
            type="button"
            className="button-3 filled"
            disabled={writeInFlight || tickedKeys.length < 2}
            onClick={() => {
              setChecking(true)
            }}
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
          asAnswer={{
            planToAnswerOn: planAnsweredOn,
            existingRecordsOffered: offered.map(({ name }) => name),
            isLeftToDecide: isLeftToDecideWhenCombined(
              plan,
              planAnsweredOn,
              tickedKeys,
              savedAsNew
            ),
          }}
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
