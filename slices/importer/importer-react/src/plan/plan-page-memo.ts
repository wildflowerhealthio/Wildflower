/**
 * A plan page memo: what the plan page has already made of each record of
 * one batch, kept across the reviewer's choices. It holds each record's
 * referenced record, which the rows and the record sheet read, and each
 * row of Decided automatically. After a choice, the page asks it for every
 * row again, and gets back the same row object for each record whose row
 * shows nothing new, so only the other rows render again.
 *
 * @packageDocumentation
 */
import {
  ImportPlan,
  OnePerRecord,
  type PlanEntry,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import {
  CombinedRecords,
  type PlanResolution,
  type PossibleMerge,
  possibleMergesOfRecord,
} from '@wildflowerhealthio/importer-core/review'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, type DateTime, HashMap, MutableHashMap, Option } from 'effect'

import * as AutomaticChoiceRecordRows from './automatic-choice-records/automatic-choice-record-row/automatic-choice-record-rows.ts'
import {
  displayOfRecord,
  namedRecordOf,
  type ReferenceDisplay,
  type ReferencedRecord,
  type ReferencedRecords,
  referencedRecordOf,
} from './wording/row-text.ts'

/**
 * What a row is looked up by: everything the row shows that a choice can
 * change, as a list of objects compared one by one by identity. A row is
 * found by it and never made from it (`rowFromResolved` reads the review).
 *
 * - First, the record as resolved.
 * - Then each of its possible merges, in order.
 * - Then what the row shows of each record its references name, in the
 *   order of the references.
 * - Then the entry of the kept record it is merged into, whose title, file
 *   and choice its reason line says, or the entries of the records merged
 *   into it, which its reason line counts. A record has one or the other,
 *   or neither.
 *
 * @remarks
 * The lists are not marked apart, and need not be: a possible merge is
 * never a reference display nor an entry, the resolved record says how
 * many references there are, and its choice says whether an entry is the
 * kept record's or a merged record's.
 */
type RowDependenciesKey = readonly [
  AutomaticChoiceRecordRows.DecidedRecord,
  ...(PossibleMerge | ReferenceDisplay | PlanEntry.Type)[],
]

/**
 * The dependencies key of the row of `decided` ({@link RowDependenciesKey}).
 *
 * @param decided - The record as resolved
 * @param canonicalPossibleMerges - Its possible merges, each the memo's
 *   canonical one ({@link canonicalPossibleMergeOf})
 * @param canonicalReferenceDisplays - What the row shows of each record its
 *   references name, each the memo's canonical one
 *   ({@link canonicalReferenceDisplayOf})
 * @param entriesOfMergedOrKeptRecords - The entry of the kept record it is
 *   merged into, or the entries of the records combined into it
 */
const makeRowDependenciesKey = (
  decided: AutomaticChoiceRecordRows.DecidedRecord,
  canonicalPossibleMerges: readonly PossibleMerge[],
  canonicalReferenceDisplays: readonly ReferenceDisplay[],
  entriesOfMergedOrKeptRecords: readonly PlanEntry.Type[]
): RowDependenciesKey => [
  decided,
  ...canonicalPossibleMerges,
  ...canonicalReferenceDisplays,
  ...entriesOfMergedOrKeptRecords,
]

/**
 * What a canonical possible merge is looked up by: a possible merge's own
 * content, as objects compared one by one by identity. They are its
 * existing record, that record with what has accumulated into it applied,
 * and its differences. Two possible merges with the same key say the same
 * thing, and the memo keeps one object for both.
 *
 * @remarks
 * A possible merge depends on nothing here: it is found by its key, and
 * the one found is a possible merge the memo was handed. The table lets a
 * canonical possible merge go when its content does.
 *
 * How the plan knows of the existing record (`knownBy`) is no part of the
 * key: it is read off the record's entry, and the record as resolved,
 * first in a row's dependencies key, holds that already.
 */
type CanonicalPossibleMergeKey = readonly [
  PossibleMerge['existing'],
  PossibleMerge['existingWithContributionsApplied'],
  PossibleMerge['differences'],
]

/** The key `possibleMerge`'s canonical possible merge is looked up by ({@link CanonicalPossibleMergeKey}). */
const canonicalPossibleMergeKeyOf = ({
  existing,
  existingWithContributionsApplied,
  differences,
}: PossibleMerge): CanonicalPossibleMergeKey => [
  existing,
  existingWithContributionsApplied,
  differences,
]

/**
 * The memo of what the plan page made of one batch, titled at `readAt`.
 *
 * - `rowsFound`: a record's row ({@link rowOf}), by its dependencies key
 *   ({@link RowDependenciesKey}).
 * - `referencedRecordsFound`: by a resolved record, its referenced record
 *   ({@link referencedRecordsOf}).
 * - `canonicalReferenceDisplays`: the one object kept for every reference
 *   display that shows the same ({@link canonicalReferenceDisplayOf}).
 * - `canonicalPossibleMerges`: the one object kept for every possible merge
 *   with the same key ({@link CanonicalPossibleMergeKey}).
 *
 * @remarks
 * A row's dependencies key is compared part by part, by identity. A review makes a
 * new possible merge for every record on every choice, and a record
 * resolved again has a new referenced record. The two canonical tables
 * give each back as one object while it says the same thing, so a row's
 * dependencies key stays the same while what the row shows does.
 *
 * A reference display is all of another record that a row reads: its
 * title, and whether the reference to it as resolved is display only. So
 * an edit or a choice on a record that leaves both as they were, a merge
 * taking other fields or none, makes again the record's own row and no row
 * that references it.
 *
 * A row also shows its record's file sets and how many records reference
 * it. Those and `readAt` are in no key: a choice changes none of them, and
 * a read again resolves every record as a new object, so no row held
 * before it is given back.
 */
interface Type {
  readonly readAt: DateTime.Zoned
  readonly rowsFound: WeakTupleMap.Type<RowDependenciesKey, AutomaticChoiceRecordRows.Row>
  readonly referencedRecordsFound: WeakTupleMap.Type<
    readonly [PlanResolution.ResolvedRecord],
    ReferencedRecord
  >
  readonly canonicalReferenceDisplays: MutableHashMap.MutableHashMap<
    ReferenceDisplay,
    ReferenceDisplay
  >
  readonly canonicalPossibleMerges: WeakTupleMap.Type<CanonicalPossibleMergeKey, PossibleMerge>
}

/**
 * The memo of the batch first read at `readAt`, nothing made yet.
 *
 * @remarks
 * The caller keeps one rule: every review read through it is of that batch,
 * first read at `readAt`.
 */
const emptyWithReadAt = (readAt: DateTime.Zoned): Type => ({
  readAt,
  rowsFound: WeakTupleMap.make(),
  referencedRecordsFound: WeakTupleMap.make(),
  canonicalReferenceDisplays: MutableHashMap.empty(),
  canonicalPossibleMerges: WeakTupleMap.make(),
})

/**
 * Every record of `resolution` by its key, each as its referenced record
 * titled at the memo's `readAt` (`referencedRecordOf`): the one the memo
 * holds for the resolved record, made and held there when it holds none.
 */
const referencedRecordsOf = (memo: Type, resolution: PlanResolution.Type): ReferencedRecords =>
  HashMap.fromIterable(
    OnePerRecord.inOrder(resolution).map((resolved) => [
      RecordKeyed.keyOf(resolved),
      WeakTupleMap.getOrInsertComputed(memo.referencedRecordsFound, [resolved], () =>
        referencedRecordOf(memo.readAt, resolved)
      ),
    ])
  )

/**
 * The canonical reference display of `currentDisplay`, what a reference
 * to a record shows (`displayOfRecord`), as the one object the memo keeps
 * for every reference display that shows the same (`Equal.equals`).
 *
 * @remarks
 * Two references showing the same title, both display only or both not,
 * share one: a row's dependencies key says what the row shows, and its
 * resolved record already says which records it names.
 */
const canonicalReferenceDisplayOf = (
  memo: Type,
  currentDisplay: ReferenceDisplay
): ReferenceDisplay => {
  const equalCanonicalDisplay = MutableHashMap.get(memo.canonicalReferenceDisplays, currentDisplay)
  const hasCanonicalDisplay = Option.isSome(equalCanonicalDisplay)
  if (hasCanonicalDisplay) {
    return equalCanonicalDisplay.value
  }

  MutableHashMap.set(memo.canonicalReferenceDisplays, currentDisplay, currentDisplay)
  return currentDisplay
}

/**
 * The canonical possible merge of `possibleMerge`: the first possible merge
 * the memo was asked about with the same key
 * ({@link canonicalPossibleMergeKeyOf}). `possibleMerge` itself when it
 * is the first.
 */
const canonicalPossibleMergeOf = (memo: Type, possibleMerge: PossibleMerge): PossibleMerge =>
  WeakTupleMap.getOrInsertComputed(
    memo.canonicalPossibleMerges,
    canonicalPossibleMergeKeyOf(possibleMerge),
    () => possibleMerge
  )

/**
 * The row of `decided`, a record of `review` decided automatically
 * (`AutomaticChoiceRecordRows.rowFromResolved`): the one the memo holds for
 * its dependencies key ({@link makeRowDependenciesKey}), made and held there when it holds none.
 *
 * @param referencedRecords - Every record of `review`'s resolution as
 *   `memo` gives it ({@link referencedRecordsOf})
 */
const rowOf = (
  memo: Type,
  review: AutomaticChoiceRecordRows.ReviewForRows,
  referencedRecords: ReferencedRecords,
  decided: AutomaticChoiceRecordRows.DecidedRecord
): AutomaticChoiceRecordRows.Row => {
  const possibleMerges = possibleMergesOfRecord(review.possibleMerges, RecordKeyed.keyOf(decided))
  const canonicalPossibleMerges = possibleMerges.map((possibleMerge) =>
    canonicalPossibleMergeOf(memo, possibleMerge)
  )
  const canonicalReferenceDisplays = Arr.getSomes(
    decided.resolvedReferences.map((resolvedReference) =>
      Option.map(namedRecordOf(referencedRecords, resolvedReference), (referenced) =>
        canonicalReferenceDisplayOf(memo, displayOfRecord(referenced, resolvedReference))
      )
    )
  )
  const keptEntryIfCombined = Option.filter(
    ImportPlan.terminalEntryOf(review.plan, decided.entry),
    (terminal) => terminal !== decided.entry
  )
  const otherConstituents = CombinedRecords.otherConstituentsOf(
    review.combinedRecords,
    RecordKeyed.keyOf(decided)
  )
  return WeakTupleMap.getOrInsertComputed(
    memo.rowsFound,
    makeRowDependenciesKey(decided, canonicalPossibleMerges, canonicalReferenceDisplays, [
      ...Option.toArray(keptEntryIfCombined),
      ...otherConstituents,
    ]),
    () => AutomaticChoiceRecordRows.rowFromResolved(review, referencedRecords, decided)
  )
}

export { emptyWithReadAt, referencedRecordsOf, rowOf }
export type { Type }
