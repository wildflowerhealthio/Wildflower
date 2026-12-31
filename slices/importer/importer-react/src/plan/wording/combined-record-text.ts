/**
 * Combined record text: how the page names an imported record beside its
 * file, and what it says became of a record combined into another imported
 * record, read off the kept record's choice.
 *
 * @packageDocumentation
 */
import {
  type BatchAsRead,
  type FileSetMember,
  ImportPlan,
  type PlanEntry,
  type RecordChoice,
  type RecordDesignation,
  RecordKeyed,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { CombinedRecords, type Review } from '@wildflowerhealthio/importer-core/review'
import { type DateTime, Match, Option } from 'effect'

import {
  combinedIntoItText,
  combinedIntoText,
  KICKER_SEPARATOR,
  recordFromFileText,
  TAKE_OUT_OF_COMBINATION_LINE,
  WhereKeptRecordGoes,
  whereRecordGoesNowText,
} from './plan-text.ts'
import * as RecordText from './record-text.ts'
import { existingRecordTitleOf, rowTitleOf } from './row-text.ts'

/** An imported record a sentence can name: it has a title and a file. */
type NamedRecord = RecordReviewed.Type & RecordDesignation.Type & FileSetMember.Type

/** `record` as a sentence names it, by its row title and its file in `batch`: "Tyra Banks from a.har". */
const recordFromFileOf = (
  now: DateTime.Zoned,
  batch: Pick<BatchAsRead, 'fileSets'>,
  record: NamedRecord
): string =>
  recordFromFileText({
    title: rowTitleOf(now, record),
    fileTitle: RecordText.fileTitleOf(batch, record),
  })

/**
 * Where a kept record goes, by `choiceOfKept`, the choice that decides what
 * becomes of it and of every record combined into it
 * (`ImportPlan.terminalChoiceOf`): `NotDecided` while it has none.
 */
const whereKeptRecordGoesBy = (
  now: DateTime.Zoned,
  choiceOfKept: Option.Option<RecordChoice.Terminal>
): WhereKeptRecordGoes =>
  Option.match(choiceOfKept, {
    onNone: () => WhereKeptRecordGoes.NotDecided(),
    onSome: Match.valueTags({
      SaveAsNewRecord: () => WhereKeptRecordGoes.SavedAsNew(),
      MergeIntoExistingRecord: ({ existing }) =>
        WhereKeptRecordGoes.IntoServerRecord({
          serverRecordTitle: existingRecordTitleOf(now, existing),
        }),
      DontAdd: () => WhereKeptRecordGoes.NotAdded(),
    }),
  })

/**
 * What the page says became of a record combined into `kept`, its terminal
 * record in `plan`, with no full stop (`combinedIntoText`):
 * "Combined into Tyra Banks from a.har, which is saved as new". Where the
 * kept record goes is read from the plan's choices
 * (`ImportPlan.terminalChoiceOf`).
 */
const combinedIntoTextOf = (
  now: DateTime.Zoned,
  batch: Pick<BatchAsRead, 'fileSets'>,
  plan: ImportPlan.Type,
  kept: PlanEntry.Type
): string =>
  combinedIntoText({
    kept: recordFromFileOf(now, batch, kept),
    whereKeptGoes: whereKeptRecordGoesBy(now, ImportPlan.terminalChoiceOf(plan, kept)),
  })

/**
 * What a combined record's card and sheet say over its options: what became
 * of it ({@link combinedIntoTextOf}), then how it leaves the combination: "Combined
 * into Tyra Banks from a.har, which is saved as new. Choose another option
 * to take this record out of the combination."
 */
const combinedIntoTextWithWayOutOf = (
  now: DateTime.Zoned,
  batch: Pick<BatchAsRead, 'fileSets'>,
  plan: ImportPlan.Type,
  kept: PlanEntry.Type
): string => `${combinedIntoTextOf(now, batch, plan, kept)}. ${TAKE_OUT_OF_COMBINATION_LINE}`

/**
 * What a list of decided records says of where the record of `entry` goes:
 * into another imported record ({@link combinedIntoTextOf}), or where its
 * own choice sends it, with how many records are combined into it: "Saved as
 * new · 2 records combined into it".
 */
const whereDecidedRecordGoes = (
  review: Pick<Review, 'readAt' | 'fileSets' | 'plan' | 'combinedRecords'>,
  entry: PlanEntry.Type
): string => {
  const { readAt, plan, combinedRecords } = review
  if (RecordReviewed.isCombinedIntoIncoming(entry)) {
    return ImportPlan.terminalEntryOf(plan, entry).pipe(
      Option.map((kept) => combinedIntoTextOf(readAt, review, plan, kept)),
      Option.getOrElse(() => '')
    )
  }
  return [
    whereRecordGoesNowText(whereKeptRecordGoesBy(readAt, ImportPlan.terminalChoiceOf(plan, entry))),
    combinedIntoItText(
      CombinedRecords.otherConstituentsOf(combinedRecords, RecordKeyed.keyOf(entry)).length
    ),
  ]
    .filter((part) => part !== null)
    .join(KICKER_SEPARATOR)
}

export {
  combinedIntoTextWithWayOutOf,
  combinedIntoTextOf,
  recordFromFileOf,
  whereDecidedRecordGoes,
  whereKeptRecordGoesBy,
}
