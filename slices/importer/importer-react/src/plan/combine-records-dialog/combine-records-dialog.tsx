// oxlint-disable import/max-dependencies -- the dialog lists records and edits one over the plan's values, the review's combination and synthesis and the resource editor's draft, each a module of its own
import {
  ImportPlan,
  type PlanEntry,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import {
  CombinedRecords,
  type CombineCandidate,
  combineCandidatesOfType,
  combineIncomingRecords as combineIncomingRecordsInPlan,
  editOfTerminalFrom,
  type RecordsToCombine,
  recordsToCombineOf,
  type Review,
  type SynthesizedCombination,
  synthesizedCombinationOf,
} from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ConfirmDialog, Dialog, Notice, widestLabel } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, Either, Option } from 'effect'
import { type JSX, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import type { IncomingRecordsCombination } from '../../use-import-machine.ts'
import { recordKeyText } from '../manual-inspection-record-card-ids.ts'
import { EditRefusalBanner } from '../record-sheet/resource-editor/edit-refusal-banner.tsx'
import {
  editableJsonOf,
  prettyPrintResource,
} from '../record-sheet/resource-editor/resource-editor-helpers.ts'
import { ResourceJsonField } from '../record-sheet/resource-editor/resource-json-field.tsx'
import { useResourceEditDraft } from '../record-sheet/resource-editor/use-resource-edit-draft.ts'
import * as CombinedRecordText from '../wording/combined-record-text.ts'
import {
  ANSWER_CHANGE_REMOVES_LINE,
  BACK_LABEL,
  CANCEL_LABEL,
  CANNOT_BE_COMBINED_LINE,
  CHECK_COMBINED_RECORD_LABEL,
  CLOSE_AND_LOSE_LABEL,
  disagreementLine,
  editRemovedByLaterChoiceLine,
  JSON_UNREADABLE_LINE,
  KICKER_SEPARATOR,
  LOSE_TYPED_JSON_QUESTION,
  LOSE_TYPED_COMBINED_JSON_LINE,
  MADE_FROM_HEADING,
  madeFromLine,
  COMBINE_EXPLANATION,
  COMBINE_RECORDS_LABEL,
  COMBINE_RECORDS_TITLE,
  COMBINED_RECORD_HEADING,
  COMBINED_RECORD_JSON_LABEL,
  notCombinedLine,
  SHOW_JSON_LABEL,
  combinedIntoItText,
  combinedRecordJsonLine,
  combinationRemovesOtherEditsLine,
  combinationReplacesEditsLine,
  TICK_CHANGE_REPLACES_TYPED_LINE,
  TICK_TWO_OR_MORE_LABEL,
  tickRecordsHeading,
  WhereKeptRecordGoes,
  whereCombinedRecordGoesLine,
  whereRecordGoesNowText,
} from '../wording/plan-text.ts'
import { leftToDecideNotAsText, savedAsNewNotAsText } from '../wording/same-person-question-text.ts'
import { CombinedPersonSummary } from './combined-person-summary.tsx'
import { DifferentEntitiesNotice } from './different-entities-notice.tsx'
import {
  type DifferentEntitiesTicked,
  differentEntitiesTickedOf,
} from './different-entities-ticked.ts'
import { RecordToTick } from './record-to-tick.tsx'
import { valuesSetAsideLinesOf } from './values-set-aside-lines.ts'
import { ValuesSetAsideList } from './values-set-aside-list.tsx'
import styles from './combine-records-dialog.module.css'

/** The review the dialog reads its records off: the instant a name in use is judged at, the file sets that say which files a record is from, and the plan the combination is tried in. */
type ReviewForCombination = Pick<Review, 'readAt' | 'fileSets' | 'plan'>

/**
 * A combination a same-person question's card checks as its answer: the
 * combined record is none of the existing records the card offered, so it
 * is saved as new, or left to decide on its own card when a record combined
 * into it by hand may be a server record the card did not offer.
 */
interface CombinationAsAnswer {
  /**
   * The plan the records are combined in: the question's, with what was said
   * of who its records are taken back (`planToAnswerOn`). The edits the
   * combination replaces or removes are still counted from the review's plan.
   */
  readonly planToAnswerOn: ImportPlan.Type
  /** The existing records the card offered, each as its button names it, which the combined record does not go into. */
  readonly existingRecordsOffered: readonly string[]
  /** Whether the answer leaves the combined record to decide on its own card, not saved as new (`applySamePersonAnswer`). */
  readonly isLeftToDecide: boolean
}

/** What {@link CombineRecordsDialog} lists and does. */
interface CombineRecordsDialogProps {
  readonly review: ReviewForCombination
  /** The type whose imported records it lists: one a person's records have, `Patient` or `Practitioner`. */
  readonly resourceType: string
  /** The records ticked when it opens: the one whose row opened it, or none. */
  readonly initiallyTickedKeys: readonly RecordKey.Type[]
  /**
   * The combination as a same-person question's answer: the dialog opens at
   * the second step for the records ticked, with no way back to the list,
   * since the card listed the records to tick and Cancel goes back there,
   * and the combined record is saved as new. Not given when the records are
   * combined in the review's plan, where they go as the kept record does.
   */
  readonly asAnswer?: CombinationAsAnswer
  /** Combine the ticked records into the first of them in the import, with the combined record's JSON as its edit when that is one. */
  readonly combineIncomingRecords: (combination: IncomingRecordsCombination) => void
  /**
   * The dialog has closed, by Combine records, Cancel, Escape or its ×, and
   * focus is back on what opened it: the opener unmounts the dialog.
   */
  readonly onClosed: () => void
}

/** The combined record of the records ticked, as the second step shows it; all of it read off the plan once, when the step opens. */
interface CombinedRecord extends SynthesizedCombination, RecordsToCombine {
  /** The entry of the kept record, the one the others are combined into. */
  readonly keptEntry: PlanEntry.Type
  /**
   * Where the combined record goes: as an answer, saved as new; else where
   * the kept one goes once the others are combined into it. One that only
   * waited to hear who it is is saved as new from then on
   * (`combineIncomingRecords`).
   */
  readonly whereItGoes: WhereKeptRecordGoes
  /** The entries of the records ticked, the kept one first, then the others in the order their content is taken. */
  readonly tickedEntries: readonly PlanEntry.Type[]
  /** The records combined before, by the record each is combined into, in the plan the ticked records are combined in: whose files a ticked record speaks for. */
  readonly combinedRecordsBefore: CombinedRecords.Type
  /** How many of the ticked records are edited: the combined record's JSON replaces those edits. */
  readonly editedRecords: number
  /** How many other records' edits the combination removes (`ImportPlan.keysWithEditRemoved`). */
  readonly otherEditsRemoved: number
  /** The ticked records that say they are other entities than the kept one; `None` when none does. */
  readonly differentEntities: Option.Option<DifferentEntitiesTicked>
}

/**
 * The combined record of the records under `tickedKeys` ({@link CombinedRecord}),
 * in the plan of `asAnswer`, else the review's: which is kept
 * (`recordsToCombineOf`), the JSON its edit starts from
 * (`synthesizedCombinationOf`), and the edits of the review's plan the
 * combination replaces and removes. `None` for fewer than two records, and
 * when the combination is refused, which the list lets no selection be.
 */
const combinedRecordOf = (
  { readAt, plan }: ReviewForCombination,
  asAnswer: Option.Option<CombinationAsAnswer>,
  tickedKeys: readonly RecordKey.Type[]
): Option.Option<CombinedRecord> => {
  const planToCombineIn = Option.match(asAnswer, {
    onNone: () => plan,
    onSome: ({ planToAnswerOn }) => planToAnswerOn,
  })
  return Option.flatMap(recordsToCombineOf(planToCombineIn, tickedKeys), (recordsToCombine) =>
    Either.getRight(
      Either.all({
        synthesizedCombination: synthesizedCombinationOf(planToCombineIn, recordsToCombine),
        combinedPlan: combineIncomingRecordsInPlan(planToCombineIn, {
          ...recordsToCombine,
          editOfTerminal: Option.none(),
        }),
      })
    ).pipe(
      Option.bind('keptEntry', () => ImportPlan.get(planToCombineIn, recordsToCombine.terminal)),
      Option.map(({ synthesizedCombination, combinedPlan, keptEntry }): CombinedRecord => {
        const tickedEntries = [
          keptEntry,
          ...Arr.filterMap(recordsToCombine.otherConstituents, (key) =>
            ImportPlan.get(planToCombineIn, key)
          ),
        ]
        const isEditedInReview = (entry: PlanEntry.Type): boolean =>
          Option.exists(ImportPlan.get(plan, RecordKeyed.keyOf(entry)), RecordReviewed.isEdited)
        return {
          ...recordsToCombine,
          ...synthesizedCombination,
          keptEntry,
          whereItGoes: asAnswer.pipe(
            Option.map(({ isLeftToDecide }) =>
              isLeftToDecide ? WhereKeptRecordGoes.NotDecided() : WhereKeptRecordGoes.SavedAsNew()
            ),
            Option.getOrElse(() =>
              CombinedRecordText.whereKeptRecordGoesBy(
                readAt,
                Option.flatMap(
                  ImportPlan.get(combinedPlan, recordsToCombine.terminal),
                  (keptOnceCombined) => ImportPlan.terminalChoiceOf(combinedPlan, keptOnceCombined)
                )
              )
            )
          ),
          tickedEntries,
          combinedRecordsBefore: CombinedRecords.groupedByTerminalEntry(planToCombineIn),
          differentEntities: differentEntitiesTickedOf(planToCombineIn, recordsToCombine),
          editedRecords: tickedEntries.filter(isEditedInReview).length,
          otherEditsRemoved: ImportPlan.keysWithEditRemoved({
            before: plan,
            after: combinedPlan,
          }).filter((key) => !tickedEntries.some((entry) => RecordKeyed.sameKey(entry, key)))
            .length,
        }
      })
    )
  )
}

/** What the list says of where the record of `entry` goes as its choice stands, and how many records are combined into it: "Saved as new · 1 record combined into it". */
const whereRecordGoesNow = (
  { readAt, plan }: ReviewForCombination,
  entry: PlanEntry.Type,
  recordsCombinedIntoIt: number
): string =>
  [
    whereRecordGoesNowText(
      CombinedRecordText.whereKeptRecordGoesBy(readAt, ImportPlan.terminalChoiceOf(plan, entry))
    ),
    combinedIntoItText(recordsCombinedIntoIt),
  ]
    .filter((part) => part !== null)
    .join(KICKER_SEPARATOR)

/**
 * The first step: every imported record of the type that is combined into no
 * other, a checkbox each, with its files, where it goes now and how many
 * records are combined into it; a Patient also with its birth date and
 * gender, which tell two people of one name apart. Once two or more are
 * ticked, the one the others are combined into is tagged Kept
 * (`recordsToCombineOf`). One that cannot be combined cannot be ticked, and
 * says why (`RecordToTick`).
 */
const RecordsToTick = ({
  review,
  resourceType,
  candidates,
  tickedKeys,
  headingDomId,
  onToggle,
}: {
  readonly review: ReviewForCombination
  readonly resourceType: string
  /** The DOM id of the step's heading, which names its checkboxes' group and the step. */
  readonly headingDomId: string
  readonly candidates: readonly CombineCandidate[]
  readonly tickedKeys: readonly RecordKey.Type[]
  readonly onToggle: (key: RecordKey.Type) => void
}): JSX.Element => {
  const combinedRecords = useMemo(
    () => CombinedRecords.groupedByTerminalEntry(review.plan),
    [review.plan]
  )
  const keptKeyIfSeveralTicked = Option.map(
    recordsToCombineOf(review.plan, tickedKeys),
    ({ terminal }) => terminal
  )
  return (
    <>
      <div className={styles['combine-records-dialog__heading']}>
        <h3 id={headingDomId} className={styles['combine-records-dialog__title']}>
          {tickRecordsHeading(resourceType)}
        </h3>
        <p className={styles['combine-records-dialog__line']}>{COMBINE_EXPLANATION}</p>
      </div>
      <fieldset
        aria-labelledby={headingDomId}
        className={styles['combine-records-dialog__records']}
      >
        {candidates.map(({ entry, refusal }) => {
          const key = RecordKeyed.keyOf(entry)
          const cannotBeCombined = Option.isSome(refusal)
          const otherConstituents = CombinedRecords.otherConstituentsOf(combinedRecords, key)
          return (
            <RecordToTick
              key={recordKeyText(key)}
              review={review}
              entry={entry}
              otherConstituents={otherConstituents}
              isKept={Option.exists(keptKeyIfSeveralTicked, (kept) =>
                RecordKeyed.sameKey(kept, key)
              )}
              whereItGoes={Option.some(whereRecordGoesNow(review, entry, otherConstituents.length))}
              notes={cannotBeCombined ? [CANNOT_BE_COMBINED_LINE] : []}
              isTicked={tickedKeys.some((ticked) => RecordKeyed.sameKey(ticked, key))}
              canBeTicked={!cannotBeCombined}
              onToggle={() => {
                onToggle(key)
              }}
            />
          )
        })}
      </fieldset>
    </>
  )
}

/**
 * The second step: the combined record in plain words
 * (`CombinedPersonSummary`), what its JSON does not use where the records
 * disagree (`ValuesSetAsideList`), then, under Show the JSON, closed at
 * first, the JSON, edited in place, beside the ticked records it was made
 * from, each read only as reviewed under its name, one open at a time, at
 * first the first one combined into the kept record, which the combined
 * record's JSON starts from; then what the combination replaces, why an
 * edit is refused, where the combined record goes, and Back, Cancel and
 * Combine records.
 *
 * @remarks
 * Its draft (`useResourceEditDraft`) is seeded from the synthesized record
 * when the step opens, under the resource editor's rules, and the summary
 * reads the JSON as it stands, or says it cannot be read. The JSON is sent
 * as the kept record's edit with its own identifiers alone, the others'
 * it shows left to the combination (`editOfTerminalFrom`); when that is
 * what the record writes with no edit, none is sent, which clears an edit
 * the record had. As a same-person answer it says, over its actions, that
 * the combined record is none of the existing records the card offered,
 * and is saved as new (`savedAsNewNotAsText`) or left to decide on its own
 * card (`leftToDecideNotAsText`). A refused edit opens the JSON, so what
 * to fix is in view.
 */
const CombinedRecordStep = ({
  review,
  combinedRecord,
  asAnswer,
  isShown,
  onTypedChange,
  onBack,
  onCancel,
  onCombine,
}: {
  readonly review: ReviewForCombination
  readonly combinedRecord: CombinedRecord
  readonly asAnswer: Option.Option<CombinationAsAnswer>
  /** Whether the step is the one on screen; while the reviewer is back at the list it stays, hidden, with what they typed. */
  readonly isShown: boolean
  /** Whether the JSON is other than the combined record it was seeded from: the reviewer typed something that is still there. Called as the JSON changes. */
  readonly onTypedChange: (isTyped: boolean) => void
  /** Go back to the dialog's list; `None` when the step was opened on its own, and the ticks are where it was opened from. */
  readonly onBack: Option.Option<() => void>
  readonly onCancel: () => void
  readonly onCombine: (combination: IncomingRecordsCombination) => void
}): JSX.Element => {
  const {
    synthesized,
    isCombined,
    terminal,
    otherConstituents,
    keptEntry,
    whereItGoes,
    tickedEntries,
    combinedRecordsBefore,
  } = combinedRecord
  const {
    text,
    isTextChanged,
    isChangedFromSeed,
    resourceIfReadable,
    changeText,
    refusal,
    dismissRefusal,
    tryKeepText,
  } = useResourceEditDraft(synthesized)
  const [isJsonShown, setJsonShown] = useState(false)
  const headingDomId = useId()
  const jsonDomId = useId()
  const jsonLinesDomId = useId()
  const sourcesName = useId()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const sources = useMemo(
    () =>
      tickedEntries.map((entry) => ({
        key: recordKeyText(RecordKeyed.keyOf(entry)),
        name: CombinedRecordText.recordFromFileOf(review.readAt, review, entry),
        json: prettyPrintResource(editableJsonOf(RecordReviewed.reviewedResourceOf(entry))).text,
      })),
    [review, tickedEntries]
  )
  const tickedRecords = useMemo(
    () =>
      tickedEntries.map((entry) => ({
        entry,
        recordsCombinedIntoIt: CombinedRecords.otherConstituentsOf(
          combinedRecordsBefore,
          RecordKeyed.keyOf(entry)
        ),
      })),
    [tickedEntries, combinedRecordsBefore]
  )
  useLayoutEffect(() => {
    if (!isShown) return
    // The step opens at its top, with focus on its heading, where a screen reader starts reading it.
    headingRef.current?.focus({ preventScroll: true })
    const dialog = headingRef.current?.closest('dialog')
    if (dialog !== null && dialog !== undefined) dialog.scrollTop = 0
  }, [isShown])
  const keptRecord = CombinedRecordText.recordFromFileOf(review.readAt, review, keptEntry)
  const valuesSetAsideLines = useMemo(
    () => valuesSetAsideLinesOf(review, { terminal, whereItGoes }, combinedRecord.valuesSetAside),
    [review, terminal, whereItGoes, combinedRecord]
  )
  const isAnyContentValueSetAside = combinedRecord.valuesSetAside.some(
    ({ reason }) => reason._tag !== 'IdentifierWithoutSystemOrValue'
  )

  const handleCombine = (keepEditedShortenedValues: boolean): void => {
    const decoded = tryKeepText(keepEditedShortenedValues)
    if (Option.isNone(decoded)) {
      setJsonShown(true)
      return
    }
    onCombine({
      terminal,
      otherConstituents,
      editOfTerminal: editOfTerminalFrom(combinedRecord, decoded.value),
    })
  }
  const replacedLines = [
    ...(isCombined ? [] : [notCombinedLine({ keptRecord, whereItGoes })]),
    ...(combinedRecord.editedRecords === 0
      ? []
      : [combinationReplacesEditsLine(combinedRecord.editedRecords)]),
    ...(combinedRecord.otherEditsRemoved === 0
      ? []
      : [combinationRemovesOtherEditsLine(combinedRecord.otherEditsRemoved)]),
  ]
  const jsonLines = [
    combinedRecordJsonLine({ keptRecord, whereItGoes }),
    ...(isCombined ? [madeFromLine({ keptRecord, whereItGoes })] : []),
    // An answer's card says what removes it, over the actions.
    ...(Option.isSome(asAnswer) ? [] : [editRemovedByLaterChoiceLine({ keptRecord, whereItGoes })]),
  ]
  const isJsonUnreadable = Option.isNone(resourceIfReadable)
  const whatIsSavedLines = [
    Option.match(asAnswer, {
      onNone: () => whereCombinedRecordGoesLine({ keptRecord, whereItGoes }),
      onSome: ({ existingRecordsOffered, isLeftToDecide }) =>
        isLeftToDecide
          ? leftToDecideNotAsText(existingRecordsOffered)
          : savedAsNewNotAsText(existingRecordsOffered),
    }),
    ...(isCombined && isAnyContentValueSetAside
      ? [
          disagreementLine({
            keptRecord,
            whereItGoes,
            isAnyNameCovered: combinedRecord.valuesSetAside.some(
              ({ field, reason }) => field === 'name' && reason._tag === 'CoveredByAnotherEntry'
            ),
          }),
        ]
      : []),
    ...(Option.isSome(asAnswer) ? [ANSWER_CHANGE_REMOVES_LINE] : []),
  ]
  return (
    <section
      hidden={!isShown}
      aria-labelledby={headingDomId}
      className={styles['combine-records-dialog__step']}
    >
      <h3
        ref={headingRef}
        id={headingDomId}
        tabIndex={-1}
        className={styles['combine-records-dialog__title']}
      >
        {COMBINED_RECORD_HEADING}
      </h3>
      {resourceIfReadable.pipe(
        Option.map((resource) => (
          <CombinedPersonSummary
            key="summary"
            review={review}
            resource={resource}
            tickedRecords={tickedRecords}
            isEdited={isTextChanged}
          />
        )),
        Option.getOrNull
      )}
      {combinedRecord.differentEntities.pipe(
        Option.map((differentEntities) => (
          <DifferentEntitiesNotice
            key="different-entities"
            review={review}
            differentEntities={differentEntities}
          />
        )),
        Option.getOrNull
      )}
      <ValuesSetAsideList lines={valuesSetAsideLines} />
      <details
        open={isJsonShown}
        onToggle={(event) => {
          setJsonShown(event.currentTarget.open)
        }}
        className={styles['combine-records-dialog__json-disclosure']}
      >
        <summary>{SHOW_JSON_LABEL}</summary>
        <div className={styles['combine-records-dialog__json-content']}>
          <div id={jsonLinesDomId} className={styles['combine-records-dialog__heading']}>
            {jsonLines.map((line) => (
              <p key={line} className={styles['combine-records-dialog__line']}>
                {line}
              </p>
            ))}
          </div>
          <div className={styles['combine-records-dialog__combined']}>
            <div className={styles['combine-records-dialog__json']}>
              <label
                htmlFor={jsonDomId}
                className={cn('text-label-2', styles['combine-records-dialog__label'])}
              >
                {COMBINED_RECORD_JSON_LABEL}
              </label>
              <ResourceJsonField
                id={jsonDomId}
                aria-describedby={jsonLinesDomId}
                value={text}
                onChange={(event) => {
                  changeText(event.target.value)
                  // In the same update, so a close asked for at once already asks first.
                  onTypedChange(isChangedFromSeed(event.target.value))
                }}
                rows={18}
              />
            </div>
            <div className={styles['combine-records-dialog__sources']}>
              <p className={cn('text-label-2', styles['combine-records-dialog__label'])}>
                {MADE_FROM_HEADING}
              </p>
              {sources.map(({ key, name, json }, index) => (
                <details
                  key={key}
                  name={sourcesName}
                  open={index === 1 ? true : undefined}
                  className={styles['combine-records-dialog__source']}
                >
                  <summary>{name}</summary>
                  <ResourceJsonField aria-label={name} value={json} readOnly rows={12} />
                </details>
              ))}
            </div>
          </div>
        </div>
      </details>
      {replacedLines.length === 0 ? null : (
        <Notice tone="warning">{replacedLines.join(' ')}</Notice>
      )}
      {refusal.pipe(
        Option.map((shown) => (
          <EditRefusalBanner
            key="edit-refusal"
            refusal={shown}
            onGoBack={dismissRefusal}
            onKeepAnyway={() => {
              handleCombine(true)
            }}
          />
        )),
        Option.getOrNull
      )}
      {isJsonUnreadable ? <Notice tone="warning">{JSON_UNREADABLE_LINE}</Notice> : null}
      <div className={styles['combine-records-dialog__heading']}>
        {whatIsSavedLines.map((line) => (
          <p key={line} className={styles['combine-records-dialog__line']}>
            {line}
          </p>
        ))}
      </div>
      <div className={styles['combine-records-dialog__buttons']}>
        {onBack.pipe(
          Option.map((goBack) => (
            <button key="back" type="button" className="button-3 outline" onClick={goBack}>
              {BACK_LABEL}
            </button>
          )),
          Option.getOrNull
        )}
        <button type="button" className="button-3 outline" onClick={onCancel}>
          {CANCEL_LABEL}
        </button>
        <button
          type="button"
          className="button-3 filled"
          onClick={() => {
            handleCombine(false)
          }}
        >
          {COMBINE_RECORDS_LABEL}
        </button>
      </div>
    </section>
  )
}

/**
 * The combine dialog: combine several imported records of one type into
 * one, in two steps. First it lists every record of the type that is
 * combined into no other (importer-core's `combineCandidatesOfType`), a checkbox each,
 * the one whose row opened it ticked already;
 * with two or more ticked, **Check the combined record** goes on. Then it
 * shows one record made from them all (`synthesizedCombinationOf`), in plain
 * words over its JSON to edit beside the ticked records, and **Combine records** combines the others into
 * the first of them in the import (`recordsToCombineOf`), which is never
 * asked, with the JSON as that record's edit, or no edit when the JSON is
 * what the record writes without one. Cancel, Escape, the × and a click
 * outside change nothing, and ask first ({@link LOSE_TYPED_JSON_QUESTION})
 * while the JSON holds what the reviewer typed; Back goes to the list with
 * the ticks as they were. Opened by a same-person question's card, which
 * has its own list, it starts at the second step and has no Back, and shows
 * the record its answer would make, saved as new or left to decide
 * (`asAnswer`).
 *
 * @remarks
 * The combined record is read off the plan once, when the second step opens
 * for a selection ({@link combinedRecordOf}), never as the reviewer types,
 * and its draft is seeded then. Back keeps the step, hidden, with what was
 * typed, and going on shows it again; a tick changed makes it anew, which
 * the list says over its actions while something is typed
 * ({@link TICK_CHANGE_REPLACES_TYPED_LINE}). The
 * first checkbox still to tick has focus when the dialog opens and on
 * Back (the first that can be ticked when all are), and the second step's heading when it does; the `Dialog` puts focus back on what
 * opened it.
 */
const CombineRecordsDialog = ({
  review,
  resourceType,
  initiallyTickedKeys,
  asAnswer: asAnswerIfGiven,
  combineIncomingRecords,
  onClosed,
}: CombineRecordsDialogProps): JSX.Element => {
  const { plan } = review
  const asAnswer = Option.fromNullable(asAnswerIfGiven)
  const [open, setOpen] = useState(true)
  const [tickedKeys, setTickedKeys] = useState<readonly RecordKey.Type[]>(initiallyTickedKeys)
  const [combinedRecordIfMade, setCombinedRecordIfMade] = useState<Option.Option<CombinedRecord>>(
    () =>
      Option.isSome(asAnswer)
        ? combinedRecordOf(review, asAnswer, initiallyTickedKeys)
        : Option.none()
  )
  const [isChecking, setChecking] = useState(() => Option.isSome(combinedRecordIfMade))
  const [isTyped, setTyped] = useState(false)
  const [isAskingToClose, setAskingToClose] = useState(false)
  const candidates = useMemo(
    () => combineCandidatesOfType(plan, resourceType),
    [plan, resourceType]
  )
  const listRef = useRef<HTMLElement>(null)
  const listHeadingDomId = useId()
  useLayoutEffect(() => {
    // After the dialog's own layout effect has shown it, which focuses its
    // first control (the ×): the list is where a reviewer starts, and comes
    // back to.
    if (isChecking) return
    const checkboxes = [
      ...(listRef.current?.querySelectorAll<HTMLInputElement>(
        'input[type="checkbox"]:not(:disabled)'
      ) ?? []),
    ]
    const nextToTick = checkboxes.find(({ checked }) => !checked) ?? checkboxes[0]
    nextToTick?.focus()
  }, [isChecking])
  const canGoOn = tickedKeys.length >= 2
  const close = (): void => {
    setOpen(false)
  }
  const handleCancel = (): void => {
    if (isTyped) setAskingToClose(true)
    else close()
  }
  return (
    <>
      <Dialog
        open={open}
        onClose={onClosed}
        onCancel={(event) => {
          if (!isTyped) return
          event.preventDefault()
          setAskingToClose(true)
        }}
        title={COMBINE_RECORDS_TITLE}
        width={isChecking ? 'screen' : 'column'}
      >
        {combinedRecordIfMade.pipe(
          Option.map((combinedRecord) => (
            <CombinedRecordStep
              key="combined-record"
              review={review}
              combinedRecord={combinedRecord}
              asAnswer={asAnswer}
              isShown={isChecking}
              onTypedChange={setTyped}
              onBack={
                Option.isSome(asAnswer)
                  ? Option.none()
                  : Option.some(() => {
                      setChecking(false)
                    })
              }
              onCancel={handleCancel}
              onCombine={(combination) => {
                combineIncomingRecords(combination)
                close()
              }}
            />
          )),
          Option.getOrNull
        )}
        <section
          ref={listRef}
          hidden={isChecking}
          aria-labelledby={listHeadingDomId}
          className={styles['combine-records-dialog__step']}
        >
          <RecordsToTick
            headingDomId={listHeadingDomId}
            review={review}
            resourceType={resourceType}
            candidates={candidates}
            tickedKeys={tickedKeys}
            onToggle={(key) => {
              setTickedKeys((ticked) =>
                ticked.some((tickedKey) => RecordKeyed.sameKey(tickedKey, key))
                  ? ticked.filter((tickedKey) => !RecordKeyed.sameKey(tickedKey, key))
                  : [...ticked, key]
              )
              // Another selection is another combined record: the one made, and what was typed in it, go.
              setCombinedRecordIfMade(Option.none())
              setTyped(false)
            }}
          />
          {recordsToCombineOf(plan, tickedKeys).pipe(
            Option.flatMap((recordsToCombine) => differentEntitiesTickedOf(plan, recordsToCombine)),
            Option.map((differentEntities) => (
              <DifferentEntitiesNotice
                key="different-entities"
                review={review}
                differentEntities={differentEntities}
              />
            )),
            Option.getOrNull
          )}
          {isTyped ? <Notice tone="warning">{TICK_CHANGE_REPLACES_TYPED_LINE}</Notice> : null}
          <div className={styles['combine-records-dialog__buttons']}>
            <button type="button" className="button-3 outline" onClick={handleCancel}>
              {CANCEL_LABEL}
            </button>
            <button
              type="button"
              className="button-3 filled"
              disabled={!canGoOn}
              onClick={() => {
                if (Option.isNone(combinedRecordIfMade)) {
                  setCombinedRecordIfMade(combinedRecordOf(review, asAnswer, tickedKeys))
                }
                setChecking(true)
              }}
              {...widestLabel({ labels: [CHECK_COMBINED_RECORD_LABEL, TICK_TWO_OR_MORE_LABEL] })}
            >
              {canGoOn ? CHECK_COMBINED_RECORD_LABEL : TICK_TWO_OR_MORE_LABEL}
            </button>
          </div>
        </section>
      </Dialog>
      <ConfirmDialog
        open={isAskingToClose}
        title={LOSE_TYPED_JSON_QUESTION}
        confirmLabel={CLOSE_AND_LOSE_LABEL}
        destructive
        pending={false}
        onConfirm={() => {
          // Close the confirm first, so focus goes back into the dialog before the dialog closes and hands it on.
          flushSync(() => {
            setAskingToClose(false)
          })
          close()
        }}
        onCancel={() => {
          setAskingToClose(false)
        }}
      >
        {LOSE_TYPED_COMBINED_JSON_LINE}
      </ConfirmDialog>
    </>
  )
}

export { CombineRecordsDialog }
export type { CombinationAsAnswer, CombineRecordsDialogProps }
