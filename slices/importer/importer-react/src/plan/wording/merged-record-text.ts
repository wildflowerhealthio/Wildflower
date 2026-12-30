/**
 * Merged record text: how the page names an imported record beside its
 * file, and what it says became of a record merged into another imported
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
  type RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { type DateTime, Match, Option } from 'effect'

import {
  mergedIntoText,
  recordFromFileText,
  TAKE_OUT_OF_MERGE_LINE,
  WhereKeptRecordGoes,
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
 * becomes of it and of every record merged into it
 * (`ImportPlan.prevailingChoiceOf`): `NotDecided` while it has none.
 */
const whereKeptRecordGoesBy = (
  now: DateTime.Zoned,
  choiceOfKept: Option.Option<RecordChoice.OfPrevailingRecord>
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
 * What the page says became of a record merged into `kept`, a record of
 * `plan` that prevails for it, with no full stop (`mergedIntoText`):
 * "Merged into Tyra Banks from a.har, which is saved as new". Where the
 * kept record goes is read from the plan's choices
 * (`ImportPlan.prevailingChoiceOf`).
 */
const mergedIntoTextOf = (
  now: DateTime.Zoned,
  batch: Pick<BatchAsRead, 'fileSets'>,
  plan: ImportPlan.Type,
  kept: PlanEntry.Type
): string =>
  mergedIntoText({
    kept: recordFromFileOf(now, batch, kept),
    whereKeptGoes: whereKeptRecordGoesBy(now, ImportPlan.prevailingChoiceOf(plan, kept)),
  })

/**
 * What a merged record's card and sheet say over its options: what became
 * of it ({@link mergedIntoTextOf}), then how it leaves the merge: "Merged
 * into Tyra Banks from a.har, which is saved as new. Choose another option
 * to take this record out of the merge."
 */
const mergedIntoTextWithWayOutOf = (
  now: DateTime.Zoned,
  batch: Pick<BatchAsRead, 'fileSets'>,
  plan: ImportPlan.Type,
  kept: PlanEntry.Type
): string => `${mergedIntoTextOf(now, batch, plan, kept)}. ${TAKE_OUT_OF_MERGE_LINE}`

export { mergedIntoTextWithWayOutOf, mergedIntoTextOf, recordFromFileOf, whereKeptRecordGoesBy }
