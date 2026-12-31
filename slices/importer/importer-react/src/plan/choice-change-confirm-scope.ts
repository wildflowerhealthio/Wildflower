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
 * Records a choice change takes out of the combinations they are in, whose
 * kept records are edited: how many (`takenOut`), and those kept records,
 * named as a sentence names them. The identifiers of the records taken out
 * no longer go with them. While the kept records keep their edits
 * (`isAddedKept`), those still hold what the records taken out added;
 * false when the same change removes an edit of one of them.
 */
interface TakenOutOfCombination {
  readonly takenOut: number
  readonly keptRecords: Arr.NonEmptyReadonlyArray<string>
  readonly isAddedKept: boolean
}

/**
 * What a choice change asks about before it is made.
 *
 * - It removes edits (`editsRemoved` of them): of the one record it changes
 *   (`Record`), or of that record when other records are combined into it, so
 *   its edit is the combined record's JSON (`KeptRecord`); of the several it
 *   changes (`Records`); or of records after them that update the same
 *   existing record, whose edits start from what the changed records bring
 *   to it, and maybe of theirs too (`RecordsAndLaterRecords`). Of several,
 *   `combinedJsons` of the edits removed are combined records' JSON, the
 *   rest what the reviewer typed, and `isEachCombinationKept` says whether
 *   every one of those combinations keeps all its records. Each also says
 *   the records the change takes out of combinations whose kept records
 *   are edited (`takenOut`), when it takes any.
 * - It removes none, but takes records out of combinations whose kept
 *   records are edited (`TakenOutOfCombination`).
 */
type ChoiceChangeConfirmScope = Data.TaggedEnum<{
  Record: { readonly takenOut: Option.Option<TakenOutOfCombination> }
  KeptRecord: { readonly takenOut: Option.Option<TakenOutOfCombination> }
  Records: {
    readonly editsRemoved: number
    readonly combinedJsons: number
    readonly isEachCombinationKept: boolean
    readonly takenOut: Option.Option<TakenOutOfCombination>
  }
  RecordsAndLaterRecords: {
    readonly editsRemoved: number
    readonly combinedJsons: number
    readonly isEachCombinationKept: boolean
    readonly takenOut: Option.Option<TakenOutOfCombination>
  }
  TakenOutOfCombination: TakenOutOfCombination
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
 * that is no combination with an incoming record, a reset, or an existing record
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

/** Whether records are combined into the record under `key` in `review`, so its edit is the combined record's JSON. */
const isCombinedJson = (review: Pick<Review, 'combinedRecords'>, key: RecordKey.Type): boolean =>
  Arr.isNonEmptyReadonlyArray(CombinedRecords.otherConstituentsOf(review.combinedRecords, key))

/**
 * Which edits removed `change` asks about, `editsRemoved`: when every one
 * is of a record it names, by how many it names, and for one, whether
 * records are combined into it in `review`; else some are of records after
 * them into the same existing record. With `takenOut`, the records it also
 * takes out of combinations.
 */
const editsRemovedScope = ({
  review,
  change,
  editsRemoved,
  takenOut,
}: {
  readonly review: Pick<Review, 'combinedRecords'>
  readonly change: ChoiceChangeEvent
  readonly editsRemoved: Arr.NonEmptyReadonlyArray<RecordKey.Type>
  readonly takenOut: Option.Option<TakenOutOfCombination>
}): ChoiceChangeConfirmScope => {
  const changed = keysOf(change)
  const isOfChangedOnly = editsRemoved.every((removed) =>
    changed.some((key) => RecordKeyed.sameKey(key, removed))
  )
  const combinedJsonKeys = editsRemoved.filter((key) => isCombinedJson(review, key))
  const givenTheirOwnChoice = keysGivenTheirOwnChoiceBy(change)
  const counts = {
    editsRemoved: editsRemoved.length,
    combinedJsons: combinedJsonKeys.length,
    isEachCombinationKept: combinedJsonKeys.every((kept) =>
      CombinedRecords.otherConstituentsOf(review.combinedRecords, kept).every(
        (combined) => !givenTheirOwnChoice.some((key) => RecordKeyed.sameKey(key, combined))
      )
    ),
    takenOut,
  }
  if (!isOfChangedOnly) return ChoiceChangeConfirmScope.RecordsAndLaterRecords(counts)
  if (changed.length !== 1) return ChoiceChangeConfirmScope.Records(counts)
  return combinedJsonKeys.length === 0
    ? ChoiceChangeConfirmScope.Record({ takenOut })
    : ChoiceChangeConfirmScope.KeptRecord({ takenOut })
}

/**
 * The records `change` takes out of the combinations they are in
 * ({@link TakenOutOfCombination}), when the kept record of any of those
 * combinations is edited: how many it takes out of those combinations, and
 * those kept records, each once, in the order of the records taken out, and
 * whether they all keep their edits, none being among `editsRemoved`. A
 * record is taken out when it is combined into another incoming record and
 * `change` gives it a choice of its own. `None` when it takes none out of
 * such a combination.
 */
const takenOutOfCombinationOf = ({
  review,
  change,
  editsRemoved,
}: {
  readonly review: Pick<Review, 'readAt' | 'fileSets' | 'plan'>
  readonly change: ChoiceChangeEvent
  readonly editsRemoved: readonly RecordKey.Type[]
}): Option.Option<TakenOutOfCombination> => {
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
        Option.some({
          takenOut: editedKeptEntries.length,
          keptRecords: Arr.map(keptEntries, (entry) =>
            CombinedRecordText.recordFromFileOf(review.readAt, review, entry)
          ),
          isAddedKept: keptEntries.every(
            (kept) => !editsRemoved.some((removed) => RecordKeyed.sameKey(kept, removed))
          ),
        }),
    }
  )
}

/**
 * What `change`, a choice change to `review`'s plan that removes the edits
 * of `editsRemoved` (`ReviewMachine.editsRemovedBy`), asks about before it
 * is made: the edits it removes, with the records it also takes out of
 * combinations whose kept records are edited, else those records alone;
 * `None` when it asks nothing.
 */
const makeConfirmScope = ({
  review,
  change,
  editsRemoved,
}: {
  readonly review: Pick<Review, 'readAt' | 'fileSets' | 'plan' | 'combinedRecords'>
  readonly change: ChoiceChangeEvent
  readonly editsRemoved: readonly RecordKey.Type[]
}): Option.Option<ChoiceChangeConfirmScope> => {
  const takenOut = takenOutOfCombinationOf({ review, change, editsRemoved })
  return Arr.match(editsRemoved, {
    onEmpty: () => Option.map(takenOut, ChoiceChangeConfirmScope.TakenOutOfCombination),
    onNonEmpty: (removed) =>
      Option.some(editsRemovedScope({ review, change, editsRemoved: removed, takenOut })),
  })
}

export { ChoiceChangeConfirmScope, makeConfirmScope }
export type { TakenOutOfCombination }
