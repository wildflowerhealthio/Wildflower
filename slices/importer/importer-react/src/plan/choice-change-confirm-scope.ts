import {
  ImportPlan,
  type PlanEntry,
  type RecordKey,
  RecordChoice,
  RecordKeyed,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { CombinedRecords, type Review } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Data, Match, Option } from 'effect'

import type { ChoiceChangeEvent } from '../use-import-machine.ts'
import * as CombinedRecordText from './wording/combined-record-text.ts'

/**
 * What a choice change asks about before it is made.
 *
 * - It removes edits (`editsRemoved` of them): of the one record it changes
 *   (`Record`), or of that record when other records are combined into it, so
 *   its edit is the combined record's JSON (`KeptRecord`); of the several it
 *   changes (`Records`); or of records after them that update the same
 *   existing record, whose edits start from what the changed records bring
 *   to it, and maybe of theirs too (`RecordsAndLaterRecords`).
 * - It removes none, but takes `takenOut` records out of the combinations
 *   they are in, whose kept records, named as a sentence names them, have edits
 *   that still hold what those records added (`TakenOutOfCombination`). Nothing is
 *   removed from those edits.
 */
type ChoiceChangeConfirmScope = Data.TaggedEnum<{
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  Record: Record<never, never>
  // oxlint-disable-next-line typescript/no-generated-empty-object-type -- an empty variant
  KeptRecord: Record<never, never>
  Records: { readonly editsRemoved: number }
  RecordsAndLaterRecords: { readonly editsRemoved: number }
  TakenOutOfCombination: {
    readonly takenOut: number
    readonly keptRecords: Arr.NonEmptyReadonlyArray<string>
  }
}>

const ChoiceChangeConfirmScope = Data.taggedEnum<ChoiceChangeConfirmScope>()

/** The keys of the records `change` names: its keys, the one an existing record is picked for, or those combined with another incoming record. */
const keysOf = (change: ChoiceChangeEvent): readonly RecordKey.Type[] =>
  Match.valueTags(change, {
    ChoiceMade: ({ keys }) => keys,
    ChoicesReset: ({ keys }) => keys,
    ExistingRecordPicked: ({ key }) => [key],
    IncomingRecordsCombined: ({ otherConstituents }) => otherConstituents,
  })

/**
 * The keys of the records `change` gives a choice of their own, which takes
 * one combined into another incoming record out of that combination: a choice made
 * that is no merge into an incoming record, a reset, or an existing record
 * picked.
 */
const keysGivenTheirOwnChoiceBy = (change: ChoiceChangeEvent): readonly RecordKey.Type[] =>
  Match.valueTags(change, {
    ChoiceMade: ({ keys, choice }) =>
      RecordChoice.is('CombineWithIncomingRecord')(choice) ? [] : keys,
    ChoicesReset: ({ keys }) => keys,
    ExistingRecordPicked: ({ key }) => [key],
    IncomingRecordsCombined: () => [],
  })

/**
 * Which edits removed `change` asks about, `editsRemoved`: when every one
 * is of a record it names, by how many it names, and for one, whether
 * records are combined into it in `review`; else some are of records after
 * them into the same existing record.
 */
const editsRemovedScope = ({
  review,
  change,
  editsRemoved,
}: {
  readonly review: Pick<Review, 'combinedRecords'>
  readonly change: ChoiceChangeEvent
  readonly editsRemoved: Arr.NonEmptyReadonlyArray<RecordKey.Type>
}): ChoiceChangeConfirmScope => {
  const changed = keysOf(change)
  const isOfChangedOnly = editsRemoved.every((removed) =>
    changed.some((key) => RecordKeyed.sameKey(key, removed))
  )
  if (!isOfChangedOnly)
    return ChoiceChangeConfirmScope.RecordsAndLaterRecords({ editsRemoved: editsRemoved.length })
  if (changed.length !== 1)
    return ChoiceChangeConfirmScope.Records({ editsRemoved: editsRemoved.length })
  const recordsCombinedWithIt = CombinedRecords.otherConstituentsOf(
    review.combinedRecords,
    Arr.headNonEmpty(editsRemoved)
  ).length
  return recordsCombinedWithIt === 0
    ? ChoiceChangeConfirmScope.Record()
    : ChoiceChangeConfirmScope.KeptRecord()
}

/**
 * The records `change` takes out of the combinations they are in, as
 * `TakenOutOfCombination`, when the kept record of any of those combinations is
 * edited: how many it takes out of those combinations, and those kept records,
 * each once, in the order of the records taken out. A record is taken out
 * when it is combined into another incoming record and `change` gives it a
 * choice of its own. `None` when it takes none out of such a combination.
 */
const takenOutOfMergeScope = ({
  review,
  change,
}: {
  readonly review: Pick<Review, 'readAt' | 'fileSets' | 'plan'>
  readonly change: ChoiceChangeEvent
}): Option.Option<ChoiceChangeConfirmScope> => {
  const editedKeptEntries = Arr.filterMap(keysGivenTheirOwnChoiceBy(change), (key) =>
    ImportPlan.get(review.plan, key).pipe(
      Option.filter(RecordReviewed.isCombinedWithIncoming),
      Option.flatMap((combined) => ImportPlan.terminalEntryOf(review.plan, combined)),
      Option.filter(RecordReviewed.isEdited)
    )
  )
  return Arr.match(
    Arr.dedupeWith(editedKeptEntries, (left: PlanEntry.Type, right: PlanEntry.Type) =>
      RecordKeyed.sameKey(left, right)
    ),
    {
      onEmpty: () => Option.none(),
      onNonEmpty: (keptEntries) =>
        Option.some(
          ChoiceChangeConfirmScope.TakenOutOfCombination({
            takenOut: editedKeptEntries.length,
            keptRecords: Arr.map(keptEntries, (entry) =>
              CombinedRecordText.recordFromFileOf(review.readAt, review, entry)
            ),
          })
        ),
    }
  )
}

/**
 * What `change`, a choice change to `review`'s plan that removes the edits
 * of `editsRemoved` (`ReviewMachine.editsRemovedBy`), asks about before it
 * is made: the edits it removes, else the records it takes out of combinations
 * whose kept records are edited; `None` when it asks nothing.
 */
const makeConfirmScope = ({
  review,
  change,
  editsRemoved,
}: {
  readonly review: Pick<Review, 'readAt' | 'fileSets' | 'plan' | 'combinedRecords'>
  readonly change: ChoiceChangeEvent
  readonly editsRemoved: readonly RecordKey.Type[]
}): Option.Option<ChoiceChangeConfirmScope> =>
  Arr.match(editsRemoved, {
    onEmpty: () => takenOutOfMergeScope({ review, change }),
    onNonEmpty: (removed) =>
      Option.some(editsRemovedScope({ review, change, editsRemoved: removed })),
  })

export { ChoiceChangeConfirmScope, makeConfirmScope }
