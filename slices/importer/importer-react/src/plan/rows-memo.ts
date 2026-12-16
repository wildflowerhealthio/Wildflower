/**
 * A rows memo: the rows of Decided automatically that the plan page has
 * already made for one batch. After a choice, the page asks it for every
 * row again, and gets back the same row object for each record whose row
 * shows nothing new, so only the other rows render again.
 *
 * @packageDocumentation
 */
import { RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import {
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
 * The memo of one batch's rows, titled at `readAt`.
 *
 * - `rowsFound`: a record's row ({@link rowOf}), by what the row shows that
 *   a choice can change: the record as resolved, then its possible merges,
 *   then what it shows of each record its references name.
 * - `referencedRecordsFound`: by a resolved record, its referenced record
 *   ({@link referencedRecordsOf}).
 * - `canonicalReferenceDisplays`: the one object kept for every reference
 *   display that shows the same ({@link canonicalReferenceDisplayOf}).
 * - `canonicalPossibleMerges`: the one object kept for every possible merge
 *   made of the same parts ({@link canonicalPossibleMergeOf}).
 *
 * @remarks
 * `rowsFound` compares the parts of its key by identity. A review makes a
 * new possible merge for every record on every choice, and a record
 * resolved again has a new referenced record. The two canonical tables
 * give each back as one object while it says the same thing, so a row's
 * key stays the same while what the row shows does.
 *
 * A reference display is all of another record that a row reads: its
 * title, and whether it is not added. So an edit or a choice on a record
 * that leaves both as they were, a merge taking other fields or none,
 * makes again the record's own row and no row that references it.
 *
 * A row also shows its record's file sets and how many records reference
 * it. Those and `readAt` are in no key: a choice changes none of them, and
 * a read again resolves every record as a new object, so no row held
 * before it is given back.
 */
interface Type {
  readonly readAt: DateTime.Zoned
  readonly rowsFound: WeakTupleMap.Type<
    readonly [AutomaticChoiceRecordRows.DecidedRecord, ...(PossibleMerge | ReferenceDisplay)[]],
    AutomaticChoiceRecordRows.Row
  >
  readonly referencedRecordsFound: WeakTupleMap.Type<
    readonly [PlanResolution.ResolvedRecord],
    ReferencedRecord
  >
  readonly canonicalReferenceDisplays: MutableHashMap.MutableHashMap<
    ReferenceDisplay,
    ReferenceDisplay
  >
  readonly canonicalPossibleMerges: WeakTupleMap.Type<
    readonly [
      PossibleMerge['existing'],
      PossibleMerge['existingWithContributionsApplied'],
      PossibleMerge['differences'],
    ],
    PossibleMerge
  >
}

/**
 * The memo of the batch first read at `readAt`, nothing made yet.
 *
 * @remarks
 * The caller keeps one rule: every review read through it is of that batch,
 * first read at `readAt`.
 */
const of = (readAt: DateTime.Zoned): Type => ({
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
    resolution.map((resolved) => [
      RecordKeyed.keyOf(resolved),
      WeakTupleMap.getOrInsertComputed(memo.referencedRecordsFound, [resolved], () =>
        referencedRecordOf(memo.readAt, resolved)
      ),
    ])
  )

/**
 * The canonical reference display of `referenced`: what a reference to it
 * shows (`displayOfRecord`), as the one object the memo keeps for every
 * reference display that shows the same (`Equal.equals`).
 *
 * @remarks
 * Two records with the same title, both added or both not, share one: a
 * row's key says what the row shows, and its resolved record already says
 * which records it names.
 */
const canonicalReferenceDisplayOf = (
  memo: Type,
  referenced: ReferencedRecord
): ReferenceDisplay => {
  const currentDisplay = displayOfRecord(referenced)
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
 * the memo was asked about that is made of the same existing record, the
 * same record with what has accumulated into it applied, and the same
 * differences, each the same object. `possibleMerge` itself when it is the
 * first.
 *
 * @remarks
 * How the plan knows of the existing record (`knownBy`) is no part of it:
 * it is read off the record's entry, which a row's key holds already.
 */
const canonicalPossibleMergeOf = (memo: Type, possibleMerge: PossibleMerge): PossibleMerge =>
  WeakTupleMap.getOrInsertComputed(
    memo.canonicalPossibleMerges,
    [
      possibleMerge.existing,
      possibleMerge.existingWithContributionsApplied,
      possibleMerge.differences,
    ],
    () => possibleMerge
  )

/**
 * The row of `decided`, a record of `review` decided automatically
 * (`AutomaticChoiceRecordRows.rowFromResolved`): the one the memo holds for
 * what the row shows, made and held there when it holds none.
 *
 * @param referencedRecords - Every record of `review`'s resolution as
 *   `memo` gives it ({@link referencedRecordsOf})
 */
const rowOf = (
  memo: Type,
  review: AutomaticChoiceRecordRows.ReviewedRecords,
  referencedRecords: ReferencedRecords,
  decided: AutomaticChoiceRecordRows.DecidedRecord
): AutomaticChoiceRecordRows.Row => {
  const possibleMerges = possibleMergesOfRecord(review.possibleMerges, RecordKeyed.keyOf(decided))
  const canonicalPossibleMerges = possibleMerges.map((possibleMerge) =>
    canonicalPossibleMergeOf(memo, possibleMerge)
  )
  const recordsNamed = Arr.getSomes(
    decided.resolvedReferences.map((resolvedReference) =>
      namedRecordOf(referencedRecords, resolvedReference)
    )
  )
  const canonicalReferenceDisplays = recordsNamed.map((referenced) =>
    canonicalReferenceDisplayOf(memo, referenced)
  )
  return WeakTupleMap.getOrInsertComputed(
    memo.rowsFound,
    [decided, ...canonicalPossibleMerges, ...canonicalReferenceDisplays],
    () => AutomaticChoiceRecordRows.rowFromResolved(review, referencedRecords, decided)
  )
}

export { of, referencedRecordsOf, rowOf }
export type { Type }
