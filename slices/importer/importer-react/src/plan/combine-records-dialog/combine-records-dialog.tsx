// oxlint-disable import/max-dependencies -- the dialog lists records and edits one over the plan's values, the review's merge and synthesis and the resource editor's draft, each a module of its own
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
import {
  Chip,
  ConfirmDialog,
  Dialog,
  Notice,
  widestLabel,
} from '@wildflowerhealthio/react-tundraish'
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
  BACK_LABEL,
  CANCEL_LABEL,
  CANNOT_BE_MERGED_LINE,
  CHECK_MERGED_RECORD_LABEL,
  CLOSE_AND_LOSE_LABEL,
  differentEntitiesWarning,
  editRemovedByLaterChoiceLine,
  IMPORTED_KICKER,
  KEPT_RECORD_TAG,
  KICKER_SEPARATOR,
  LOSE_TYPED_JSON_QUESTION,
  LOSE_TYPED_MERGED_JSON_LINE,
  MADE_FROM_HEADING,
  madeFromLine,
  MERGE_EXPLANATION,
  MERGE_RECORDS_LABEL,
  MERGE_RECORDS_TITLE,
  MERGED_RECORD_HEADING,
  MERGED_RECORD_JSON_LABEL,
  notCombinedLine,
  mergedIntoItText,
  mergedRecordJsonLine,
  mergeRemovesOtherEditsLine,
  mergeReplacesEditsLine,
  TICK_CHANGE_REPLACES_TYPED_LINE,
  TICK_TWO_OR_MORE_LABEL,
  tickRecordsHeading,
  whereRecordGoesNowText,
} from '../wording/plan-text.ts'
import * as RecordText from '../wording/record-text.ts'
import { personDetailIfAny, rowTitleOf } from '../wording/row-text.ts'
import {
  type DifferentEntitiesTicked,
  differentEntitiesTickedOf,
} from './different-entities-ticked.ts'
import { FileTitles } from './file-titles.tsx'
import { valuesSetAsideLinesOf } from './values-set-aside-lines.ts'
import { ValuesSetAsideList } from './values-set-aside-list.tsx'
import styles from './combine-records-dialog.module.css'

/** The review the dialog reads its records off: the instant a name in use is judged at, the file sets that say which files a record is from, and the plan the combination is tried in. */
type ReviewForMerge = Pick<Review, 'readAt' | 'fileSets' | 'plan'>

/** What {@link CombineRecordsDialog} lists and does. */
interface CombineRecordsDialogProps {
  readonly review: ReviewForMerge
  /** The type whose imported records it lists: one a person's records have, `Patient` or `Practitioner`. */
  readonly resourceType: string
  /** Merge the ticked records into the first of them in the import, with the merged record's JSON as its edit when that is one. */
  readonly combineIncomingRecords: (combination: IncomingRecordsCombination) => void
  /**
   * The dialog has closed, by Merge records, Cancel, Escape or its ×, and
   * focus is back on what opened it: the opener unmounts the dialog.
   */
  readonly onClosed: () => void
}

/** The merged record of the records ticked, as the second step shows it; all of it read off the plan once, when the step opens. */
interface MergedRecord extends SynthesizedCombination, RecordsToCombine {
  /** The entry of the kept record, the one the others are combined with. */
  readonly keptEntry: PlanEntry.Type
  /** The entries of the records ticked, the kept one first, then the others in the order their content is taken. */
  readonly tickedEntries: readonly PlanEntry.Type[]
  /** How many of the ticked records are edited: the merged record's JSON replaces those edits. */
  readonly editedRecords: number
  /** How many other records' edits the combination removes (`ImportPlan.keysWithEditRemoved`). */
  readonly otherEditsRemoved: number
  /** The ticked records that say they are other entities than the kept one; `None` when none does. */
  readonly differentEntities: Option.Option<DifferentEntitiesTicked>
}

/**
 * The merged record of the records of `plan` under `tickedKeys`
 * ({@link MergedRecord}): which is kept (`recordsToCombineOf`), the JSON its
 * edit starts from (`synthesizedCombinationOf`), and the edits the combination removes.
 * `None` for fewer than two records, and when the combination is refused, which
 * the list lets no selection be.
 */
const mergedRecordOf = (
  plan: ImportPlan.Type,
  tickedKeys: readonly RecordKey.Type[]
): Option.Option<MergedRecord> =>
  Option.flatMap(recordsToCombineOf(plan, tickedKeys), (recordsToCombine) =>
    Either.getRight(
      Either.all({
        synthesizedCombination: synthesizedCombinationOf(plan, recordsToCombine),
        mergedPlan: combineIncomingRecordsInPlan(plan, {
          ...recordsToCombine,
          editOfTerminal: Option.none(),
        }),
      })
    ).pipe(
      Option.bind('keptEntry', () => ImportPlan.get(plan, recordsToCombine.terminal)),
      Option.map(({ synthesizedCombination, mergedPlan, keptEntry }): MergedRecord => {
        const tickedEntries = [
          keptEntry,
          ...Arr.filterMap(recordsToCombine.otherConstituents, (key) => ImportPlan.get(plan, key)),
        ]
        return {
          ...recordsToCombine,
          ...synthesizedCombination,
          keptEntry,
          tickedEntries,
          differentEntities: differentEntitiesTickedOf(plan, recordsToCombine),
          editedRecords: tickedEntries.filter(RecordReviewed.isEdited).length,
          otherEditsRemoved: ImportPlan.keysWithEditRemoved({
            before: plan,
            after: mergedPlan,
          }).filter((key) => !tickedEntries.some((entry) => RecordKeyed.sameKey(entry, key)))
            .length,
        }
      })
    )
  )

/**
 * The warning that ticked records say they are other entities than the
 * kept record (`differentEntitiesWarning`), each named as a sentence names
 * it. It warns; the records can still be combined.
 */
const DifferentEntitiesNotice = ({
  review,
  differentEntities: { kept, others },
}: {
  readonly review: ReviewForMerge
  readonly differentEntities: DifferentEntitiesTicked
}): JSX.Element => (
  <Notice tone="warning">
    {differentEntitiesWarning({
      keptRecord: CombinedRecordText.recordFromFileOf(review.readAt, review, kept),
      others: Arr.map(others, ({ entry, evidence }) => ({
        record: CombinedRecordText.recordFromFileOf(review.readAt, review, entry),
        evidence,
      })),
    })}
  </Notice>
)

/**
 * The first step: every imported record of the type that is combined with no
 * other, a checkbox each, with its files, where it goes now and how many
 * records are combined with it; a Patient also with its birth date and
 * gender, which tell two people of one name apart. Once two or more are
 * ticked, the one the others are combined with is tagged Kept
 * (`recordsToCombineOf`). One that cannot be combined cannot be ticked, and
 * says why. A checkbox is named by its record and file, and announces its
 * birth date and gender, its tag and why it cannot be ticked with it
 * (`aria-describedby`).
 */
const RecordsToTick = ({
  review,
  resourceType,
  candidates,
  tickedKeys,
  headingDomId,
  onToggle,
}: {
  readonly review: ReviewForMerge
  readonly resourceType: string
  /** The DOM id of the step's heading, which names its checkboxes' group and the step. */
  readonly headingDomId: string
  readonly candidates: readonly CombineCandidate[]
  readonly tickedKeys: readonly RecordKey.Type[]
  readonly onToggle: (key: RecordKey.Type) => void
}): JSX.Element => {
  const reasonDomIdPrefix = useId()
  const detailDomIdPrefix = useId()
  const keptDomIdPrefix = useId()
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
        <p className={styles['combine-records-dialog__line']}>{MERGE_EXPLANATION}</p>
      </div>
      <fieldset
        aria-labelledby={headingDomId}
        className={styles['combine-records-dialog__records']}
      >
        {candidates.map(({ entry, refusal }, index) => {
          const key = RecordKeyed.keyOf(entry)
          const isKept = Option.exists(keptKeyIfSeveralTicked, (kept) =>
            RecordKeyed.sameKey(kept, key)
          )
          const cannotBeMerged = Option.isSome(refusal)
          const otherConstituents = CombinedRecords.otherConstituentsOf(combinedRecords, key)
          // By the record's place in the list, which a tick does not change: a key's text can hold a space, which a list of ids cannot.
          const reasonDomId = `${reasonDomIdPrefix}-${index}`
          const detailDomId = `${detailDomIdPrefix}-${index}`
          const keptDomId = `${keptDomIdPrefix}-${index}`
          const detailIfAny = personDetailIfAny(
            review.readAt,
            RecordReviewed.reviewedResourceOf(entry)
          )
          return (
            <label
              key={recordKeyText(key)}
              className={cn(
                styles['combine-records-dialog__record'],
                cannotBeMerged && styles['combine-records-dialog__record--cannot-be-merged']
              )}
            >
              <input
                type="checkbox"
                className="checkbox-3"
                aria-label={CombinedRecordText.recordFromFileOf(review.readAt, review, entry)}
                aria-describedby={
                  [
                    ...(Option.isSome(detailIfAny) ? [detailDomId] : []),
                    ...(isKept ? [keptDomId] : []),
                    ...(cannotBeMerged ? [reasonDomId] : []),
                  ].join(' ') || undefined
                }
                checked={tickedKeys.some((ticked) => RecordKeyed.sameKey(ticked, key))}
                disabled={cannotBeMerged}
                onChange={() => {
                  onToggle(key)
                }}
              />
              <span className={styles['combine-records-dialog__record-text']}>
                <span className={styles['combine-records-dialog__record-title']}>
                  {rowTitleOf(review.readAt, entry)}
                  {isKept ? (
                    <span id={keptDomId}>
                      <Chip>{KEPT_RECORD_TAG}</Chip>
                    </span>
                  ) : null}
                </span>
                {detailIfAny.pipe(
                  Option.map((detail) => (
                    <span
                      key="detail"
                      id={detailDomId}
                      className={styles['combine-records-dialog__record-line']}
                    >
                      {detail}
                    </span>
                  )),
                  Option.getOrNull
                )}
                <span className={styles['combine-records-dialog__record-line']}>
                  {IMPORTED_KICKER}
                  {KICKER_SEPARATOR}
                  <FileTitles
                    fileTitles={RecordText.fileTitlesOf(review, [entry, ...otherConstituents])}
                  />
                </span>
                <span className={styles['combine-records-dialog__record-line']}>
                  {[
                    whereRecordGoesNowText(
                      CombinedRecordText.whereKeptRecordGoesBy(
                        review.readAt,
                        ImportPlan.terminalChoiceOf(review.plan, entry)
                      )
                    ),
                    mergedIntoItText(otherConstituents.length),
                  ]
                    .filter((part) => part !== null)
                    .join(KICKER_SEPARATOR)}
                </span>
                {cannotBeMerged ? (
                  <span id={reasonDomId} className={styles['combine-records-dialog__record-line']}>
                    {CANNOT_BE_MERGED_LINE}
                  </span>
                ) : null}
              </span>
            </label>
          )
        })}
      </fieldset>
    </>
  )
}

/**
 * The second step: what the merged record's JSON does not use where the
 * records disagree (`ValuesSetAsideList`), then the JSON, edited in place, beside the
 * ticked records it was made from, each read only as reviewed under its
 * name, one open at a time, at first the first one combined with the kept
 * record, which the merged record's JSON starts from; then what the combination replaces, why an edit is
 * refused, and Back, Cancel and Merge records.
 *
 * @remarks
 * Its draft (`useResourceEditDraft`) is seeded from the synthesized record
 * when the step opens, under the resource editor's rules. The JSON is sent
 * as the kept record's edit with its own identifiers alone, the others'
 * it shows left to the combination (`editOfTerminalFrom`); when that is
 * what the record writes with no edit, none is sent, which clears an edit
 * the record had.
 */
const MergedRecordStep = ({
  review,
  mergedRecord,
  isShown,
  onTypedChange,
  onBack,
  onCancel,
  onMerge,
}: {
  readonly review: ReviewForMerge
  readonly mergedRecord: MergedRecord
  /** Whether the step is the one on screen; while the reviewer is back at the list it stays, hidden, with what they typed. */
  readonly isShown: boolean
  /** Whether the JSON is other than the merged record it was seeded from: the reviewer typed something that is still there. Called as the JSON changes. */
  readonly onTypedChange: (isTyped: boolean) => void
  readonly onBack: () => void
  readonly onCancel: () => void
  readonly onMerge: (combination: IncomingRecordsCombination) => void
}): JSX.Element => {
  const { synthesized, isCombined, terminal, otherConstituents, keptEntry, tickedEntries } =
    mergedRecord
  const { text, isChangedFromSeed, changeText, refusal, dismissRefusal, tryKeepText } =
    useResourceEditDraft(synthesized)
  const headingDomId = useId()
  const jsonDomId = useId()
  const linesDomId = useId()
  const sourcesName = useId()
  const sources = useMemo(
    () =>
      tickedEntries.map((entry) => ({
        key: recordKeyText(RecordKeyed.keyOf(entry)),
        name: CombinedRecordText.recordFromFileOf(review.readAt, review, entry),
        json: prettyPrintResource(editableJsonOf(RecordReviewed.reviewedResourceOf(entry))).text,
      })),
    [review, tickedEntries]
  )
  const valuesSetAsideLines = useMemo(
    () => valuesSetAsideLinesOf(review, mergedRecord.valuesSetAside),
    [review, mergedRecord]
  )
  useLayoutEffect(() => {
    if (isShown) document.getElementById(jsonDomId)?.focus()
  }, [jsonDomId, isShown])
  const keptRecord = CombinedRecordText.recordFromFileOf(review.readAt, review, keptEntry)
  const whereItGoes = CombinedRecordText.whereKeptRecordGoesBy(
    review.readAt,
    ImportPlan.terminalChoiceOf(review.plan, keptEntry)
  )

  const handleMerge = (keepEditedShortenedValues: boolean): void => {
    const decoded = tryKeepText(keepEditedShortenedValues)
    if (Option.isNone(decoded)) return
    onMerge({
      terminal,
      otherConstituents,
      editOfTerminal: editOfTerminalFrom(mergedRecord, decoded.value),
    })
  }
  const replacedLines = [
    ...(isCombined ? [] : [notCombinedLine({ keptRecord, whereItGoes })]),
    ...(mergedRecord.editedRecords === 0
      ? []
      : [mergeReplacesEditsLine(mergedRecord.editedRecords)]),
    ...(mergedRecord.otherEditsRemoved === 0
      ? []
      : [mergeRemovesOtherEditsLine(mergedRecord.otherEditsRemoved)]),
  ]
  return (
    <section
      hidden={!isShown}
      aria-labelledby={headingDomId}
      className={styles['combine-records-dialog__step']}
    >
      <div id={linesDomId} className={styles['combine-records-dialog__heading']}>
        <h3 id={headingDomId} className={styles['combine-records-dialog__title']}>
          {MERGED_RECORD_HEADING}
        </h3>
        <p className={styles['combine-records-dialog__line']}>
          {mergedRecordJsonLine({ keptRecord, whereItGoes })}
        </p>
        {isCombined ? (
          <p className={styles['combine-records-dialog__line']}>
            {madeFromLine({
              keptRecord,
              whereItGoes,
              isAnyValueSetAside: Arr.isNonEmptyReadonlyArray(valuesSetAsideLines),
            })}
          </p>
        ) : null}
        <p className={styles['combine-records-dialog__line']}>
          {editRemovedByLaterChoiceLine({ keptRecord, whereItGoes })}
        </p>
      </div>
      {mergedRecord.differentEntities.pipe(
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
      <div className={styles['combine-records-dialog__merged']}>
        <div className={styles['combine-records-dialog__json']}>
          <label
            htmlFor={jsonDomId}
            className={cn('text-label-2', styles['combine-records-dialog__label'])}
          >
            {MERGED_RECORD_JSON_LABEL}
          </label>
          <ResourceJsonField
            id={jsonDomId}
            aria-describedby={linesDomId}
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
              handleMerge(true)
            }}
          />
        )),
        Option.getOrNull
      )}
      <div className={styles['combine-records-dialog__buttons']}>
        <button type="button" className="button-3 outline" onClick={onBack}>
          {BACK_LABEL}
        </button>
        <button type="button" className="button-3 outline" onClick={onCancel}>
          {CANCEL_LABEL}
        </button>
        <button
          type="button"
          className="button-3 filled"
          onClick={() => {
            handleMerge(false)
          }}
        >
          {MERGE_RECORDS_LABEL}
        </button>
      </div>
    </section>
  )
}

/**
 * The combine dialog: combine several imported records of one type into
 * one, in two steps. First it lists every record of the type that is
 * combined with no other (importer-core's `combineCandidatesOfType`), a checkbox each;
 * with two or more ticked, **Check the merged record** goes on. Then it
 * shows one record made from them all as JSON to edit (`synthesizedCombinationOf`)
 * beside the ticked records, and **Merge records** combines the others with
 * the first of them in the import (`recordsToCombineOf`), which is never
 * asked, with the JSON as that record's edit, or no edit when the JSON is
 * what the record writes without one. Cancel, Escape, the × and a click
 * outside change nothing, and ask first ({@link LOSE_TYPED_JSON_QUESTION})
 * while the JSON holds what the reviewer typed; Back goes to the list with
 * the ticks as they were.
 *
 * @remarks
 * The merged record is read off the plan once, when the second step opens
 * for a selection ({@link mergedRecordOf}), never as the reviewer types,
 * and its draft is seeded then. Back keeps the step, hidden, with what was
 * typed, and going on shows it again; a tick changed makes it anew, which
 * the list says over its actions while something is typed
 * ({@link TICK_CHANGE_REPLACES_TYPED_LINE}). The
 * first checkbox that can be ticked has focus when the dialog opens, and
 * the JSON when the second step does; the `Dialog` puts focus back on what
 * opened it.
 */
const CombineRecordsDialog = ({
  review,
  resourceType,
  combineIncomingRecords,
  onClosed,
}: CombineRecordsDialogProps): JSX.Element => {
  const { plan } = review
  const [open, setOpen] = useState(true)
  const [tickedKeys, setTickedKeys] = useState<readonly RecordKey.Type[]>([])
  const [mergedRecordIfMade, setMergedRecordIfMade] = useState<Option.Option<MergedRecord>>(
    Option.none()
  )
  const [isChecking, setChecking] = useState(false)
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
    if (!isChecking)
      listRef.current
        ?.querySelector<HTMLInputElement>('input[type="checkbox"]:not(:disabled)')
        ?.focus()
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
        title={MERGE_RECORDS_TITLE}
        width={isChecking ? 'screen' : 'column'}
      >
        {mergedRecordIfMade.pipe(
          Option.map((mergedRecord) => (
            <MergedRecordStep
              key="merged-record"
              review={review}
              mergedRecord={mergedRecord}
              isShown={isChecking}
              onTypedChange={setTyped}
              onBack={() => {
                setChecking(false)
              }}
              onCancel={handleCancel}
              onMerge={(combination) => {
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
              // Another selection is another merged record: the one made, and what was typed in it, go.
              setMergedRecordIfMade(Option.none())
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
                if (Option.isNone(mergedRecordIfMade)) {
                  setMergedRecordIfMade(mergedRecordOf(plan, tickedKeys))
                }
                setChecking(true)
              }}
              {...widestLabel({ labels: [CHECK_MERGED_RECORD_LABEL, TICK_TWO_OR_MORE_LABEL] })}
            >
              {canGoOn ? CHECK_MERGED_RECORD_LABEL : TICK_TWO_OR_MORE_LABEL}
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
        {LOSE_TYPED_MERGED_JSON_LINE}
      </ConfirmDialog>
    </>
  )
}

export { CombineRecordsDialog }
export type { CombineRecordsDialogProps }
