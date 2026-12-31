import {
  ImportPlan,
  type PlanEntry,
  type RecordKey,
  RecordChoice,
  RecordKeyed,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { CombinedRecords, OnePerson, type Review } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Data, Match, Option } from 'effect'

import type { ChoiceChangeEvent } from '../use-import-machine.ts'
import * as CombinedRecordText from './wording/combined-record-text.ts'

/**
 * Where records taken out of a combination go next, with their identifiers
 * and the references to them: written, saved as new or into an existing
 * record (`Written`); not added (`NotAdded`); waiting on a decision of
 * their own (`Undecided`); or, of several, not all to one of those
 * (`Several`).
 */
type WhereTakenOutGo = 'Written' | 'NotAdded' | 'Undecided' | 'Several'

/**
 * Records a choice change takes out of the combinations they are in, whose
 * kept records are edited: how many (`takenOut`), those kept records,
 * named as a sentence names them, and where the records taken out go
 * (`goTo`). The identifiers of the records taken out no longer go with the
 * kept records. While the kept records keep their edits (`isAddedKept`),
 * those still hold what the records taken out added; false when the same
 * change removes an edit of one of them.
 */
interface TakenOutOfCombination {
  readonly takenOut: number
  readonly keptRecords: Arr.NonEmptyReadonlyArray<string>
  readonly isAddedKept: boolean
  readonly goTo: WhereTakenOutGo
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
 * - It takes back the answer of a same-person question, and removes edits
 *   with it (`SamePersonAnswer`): of the records whose edit is a combined
 *   record's JSON (`combinedJsonsOf`), and of the others (`editedRecords`),
 *   each named as a sentence names it.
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
  SamePersonAnswer: {
    readonly combinedJsonsOf: readonly string[]
    readonly editedRecords: readonly string[]
  }
}>

const ChoiceChangeConfirmScope = Data.taggedEnum<ChoiceChangeConfirmScope>()

/** A choice change that names the records it changes: any but an answer taken back, which names one record of its question. */
type ChangeOfRecordsNamed = Exclude<
  ChoiceChangeEvent,
  { readonly _tag: 'SamePersonAnswerTakenBack' }
>

/** The keys of the records `onePerson` says are one person. */
const keysOfOnePerson: (onePerson: OnePerson) => readonly RecordKey.Type[] = OnePerson.$match({
  CombinedAsNew: ({ terminal, otherConstituents }) => [terminal, ...otherConstituents],
  IntoExistingRecord: ({ records }) => records,
})

/** The keys of the records `change` names: its keys, the one an existing record is picked for, those combined into another incoming record, or those an answer says are one person or saves as new. */
const keysOf = (change: ChangeOfRecordsNamed): readonly RecordKey.Type[] =>
  Match.valueTags(change, {
    ChoiceMade: ({ keys }) => keys,
    ChoicesReset: ({ keys }) => keys,
    ExistingRecordPicked: ({ key }) => [key],
    IncomingRecordsCombined: ({ otherConstituents }) => otherConstituents,
    SamePersonAnswered: ({ answer: { onePerson, savedAsNew } }) => [
      ...Option.match(onePerson, { onNone: () => [], onSome: keysOfOnePerson }),
      ...savedAsNew,
    ],
  })

/**
 * The keys of the records `change` gives a choice of their own, which takes
 * one combined into another incoming record out of that combination: a choice made
 * that is no combination with an incoming record, a reset, an existing record
 * picked, or an answer's, but for those it combines into another.
 */
const keysGivenTheirOwnChoiceBy = (change: ChangeOfRecordsNamed): readonly RecordKey.Type[] =>
  Match.valueTags(change, {
    ChoiceMade: ({ keys, choice }) =>
      RecordChoice.is('CombineIntoIncomingRecord')(choice) ? [] : keys,
    ChoicesReset: ({ keys }) => keys,
    ExistingRecordPicked: ({ key }) => [key],
    IncomingRecordsCombined: () => [],
    SamePersonAnswered: ({ answer: { onePerson, savedAsNew } }) => [
      ...Option.match(onePerson, {
        onNone: () => [],
        onSome: OnePerson.$match({
          CombinedAsNew: ({ terminal }) => [terminal],
          IntoExistingRecord: ({ records }) => records,
        }),
      }),
      ...savedAsNew,
    ],
  })

/** Whether records are combined into the record under `key` in `review`, so its edit is the combined record's JSON. */
const isCombinedJson = (review: Pick<Review, 'combinedRecords'>, key: RecordKey.Type): boolean =>
  Arr.isNonEmptyReadonlyArray(CombinedRecords.otherConstituentsOf(review.combinedRecords, key))

/** Where a choice sends a record taken out of a combination; `None` for none, a record left to its decision. */
const whereChoiceSends = (choice: Option.Option<RecordChoice.Type>): WhereTakenOutGo =>
  Option.match(choice, {
    onNone: () => 'Undecided',
    onSome: (chosen) =>
      Match.valueTags(chosen, {
        SaveAsNewRecord: (): WhereTakenOutGo => 'Written',
        MergeIntoExistingRecord: (): WhereTakenOutGo => 'Written',
        DontAdd: (): WhereTakenOutGo => 'NotAdded',
        CombineIntoIncomingRecord: (): WhereTakenOutGo => 'Undecided',
      }),
  })

/** Where `change` sends `entry`, a record it takes out of a combination: by its choice, or for a reset by its suggestion. */
const whereTakenOutGoes = (change: ChangeOfRecordsNamed, entry: PlanEntry.Type): WhereTakenOutGo =>
  Match.valueTags(change, {
    ChoiceMade: ({ choice }) => whereChoiceSends(Option.some(choice)),
    ChoicesReset: () => whereChoiceSends(RecordReviewed.suggestedChoiceOf(entry)),
    ExistingRecordPicked: (): WhereTakenOutGo => 'Written',
    IncomingRecordsCombined: (): WhereTakenOutGo => 'Undecided',
    SamePersonAnswered: (): WhereTakenOutGo => 'Written',
  })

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
  readonly change: ChangeOfRecordsNamed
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
  readonly change: ChangeOfRecordsNamed
  readonly editsRemoved: readonly RecordKey.Type[]
}): Option.Option<TakenOutOfCombination> => {
  const takenOutOfEdited = Arr.filterMap(keysGivenTheirOwnChoiceBy(change), (key) =>
    ImportPlan.get(review.plan, key).pipe(
      Option.filter(RecordReviewed.isCombinedIntoIncoming),
      Option.flatMap((combined) =>
        ImportPlan.terminalEntryOf(review.plan, combined).pipe(
          Option.filter(RecordReviewed.isEdited),
          Option.map((kept) => ({ kept, goes: whereTakenOutGoes(change, combined) }))
        )
      )
    )
  )
  const editedKeptEntries = takenOutOfEdited.map(({ kept }) => kept)
  const goTo = Arr.match(Arr.dedupe(takenOutOfEdited.map(({ goes }) => goes)), {
    onEmpty: (): WhereTakenOutGo => 'Several',
    onNonEmpty: (places) => (places.length === 1 ? places[0] : 'Several'),
  })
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
          goTo,
        }),
    }
  )
}

/**
 * What taking back a same-person answer asks about when it removes the
 * edits of `editsRemoved`: those edits, the combined records' JSON apart
 * from the others, each record named as a sentence names it.
 */
const answerTakenBackScope = (
  review: Pick<Review, 'readAt' | 'fileSets' | 'plan' | 'combinedRecords'>,
  editsRemoved: Arr.NonEmptyReadonlyArray<RecordKey.Type>
): ChoiceChangeConfirmScope => {
  const [editedKeys, combinedJsonKeys] = Arr.partition(editsRemoved, (key) =>
    isCombinedJson(review, key)
  )
  const namesOf = (keys: readonly RecordKey.Type[]): readonly string[] =>
    Arr.filterMap(keys, (key) =>
      Option.map(ImportPlan.get(review.plan, key), (entry) =>
        CombinedRecordText.recordFromFileOf(review.readAt, review, entry)
      )
    )
  return ChoiceChangeConfirmScope.SamePersonAnswer({
    combinedJsonsOf: namesOf(combinedJsonKeys),
    editedRecords: namesOf(editedKeys),
  })
}

/**
 * What `change`, a choice change to `review`'s plan that removes the edits
 * of `editsRemoved` (`ReviewMachine.editsRemovedBy`), asks about before it
 * is made: for an answer taken back, the edits it removes; for any other,
 * the edits it removes, with the records it also takes out of
 * combinations whose kept records are edited, else those records alone.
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
  if (change._tag === 'SamePersonAnswerTakenBack') {
    return Arr.match(editsRemoved, {
      onEmpty: () => Option.none(),
      onNonEmpty: (removed) => Option.some(answerTakenBackScope(review, removed)),
    })
  }
  const takenOut = takenOutOfCombinationOf({ review, change, editsRemoved })
  return Arr.match(editsRemoved, {
    onEmpty: () => Option.map(takenOut, ChoiceChangeConfirmScope.TakenOutOfCombination),
    onNonEmpty: (removed) =>
      Option.some(editsRemovedScope({ review, change, editsRemoved: removed, takenOut })),
  })
}

export { ChoiceChangeConfirmScope, makeConfirmScope }
export type { TakenOutOfCombination, WhereTakenOutGo }
