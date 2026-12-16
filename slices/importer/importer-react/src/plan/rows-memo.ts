/**
 * A rows memo: the rows of Decided automatically that the plan page has
 * already made for one batch. After a choice, the page asks it for every
 * row again, and gets back the same row object for each record whose row
 * shows nothing new, so only the other rows render again.
 *
 * @packageDocumentation
 */
import { type IncomingRecord, RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import {
  type PlanResolution,
  type PossibleMerge,
  possibleMergesOfRecord,
} from '@wildflowerhealthio/importer-core/review'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, type DateTime, Equal, HashMap, Option } from 'effect'

import * as AutomaticChoiceRecordRows from './automatic-choice-records/automatic-choice-record-row/automatic-choice-record-rows.ts'
import {
  namedRecordOf,
  type ReferencedRecord,
  type ReferencedRecords,
  referencedRecordOf,
} from './wording/row-text.ts'

/**
 * The memo of one batch's rows, titled at `readAt`.
 *
 * - `rowsFound`: a record's row ({@link rowOf}), by what the row shows that
 *   a choice can change: the record as resolved, then its possible merges,
 *   then the referenced record of each record its references name.
 * - `canonicalReferencedRecordsByRecord`: by a record, its canonical
 *   referenced records: the one object kept for every referenced record of
 *   it that says the same thing ({@link canonicalReferencedRecordOf}).
 * - `canonicalPossibleMerges`: the one object kept for every possible merge
 *   made of the same parts ({@link canonicalPossibleMergeOf}).
 *
 * @remarks
 * `rowsFound` compares the parts of its key by identity, and a review
 * makes a new referenced record and a new possible merge for every record
 * on every choice. The two canonical tables give each back as one object
 * while it says the same thing, so a row's key stays the same while what
 * the row shows does.
 *
 * A referenced record is all of a record that another record's row reads:
 * its title and how the plan counts it. So an edit or a choice that leaves
 * both as they were makes again the record's own row and no row that
 * references it. One that changes how the plan counts it, a merge that
 * now takes no field, makes those rows again too.
 *
 * A row also shows its record's file sets and how many records reference
 * it. Those and `readAt` are in no key: a choice changes none of them, and
 * a read again resolves every record as a new object, so no row held
 * before it is given back.
 */
interface Type {
  readonly readAt: DateTime.Zoned
  readonly rowsFound: WeakTupleMap.Type<
    readonly [AutomaticChoiceRecordRows.DecidedRecord, ...(PossibleMerge | ReferencedRecord)[]],
    AutomaticChoiceRecordRows.Row
  >
  readonly canonicalReferencedRecordsByRecord: WeakTupleMap.Type<
    readonly [IncomingRecord.Type],
    ReferencedRecord[]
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
  canonicalReferencedRecordsByRecord: WeakTupleMap.make(),
  canonicalPossibleMerges: WeakTupleMap.make(),
})

/**
 * The canonical referenced record of `resolved`: its referenced record
 * titled at the memo's `readAt` (`referencedRecordOf`), as the one object
 * the memo keeps for every referenced record of the record that says the
 * same thing (`Equal.equals`).
 */
const canonicalReferencedRecordOf = (
  memo: Type,
  resolved: PlanResolution.ResolvedRecord
): ReferencedRecord => {
  const recordsCurrentReferencedRecord = referencedRecordOf(memo.readAt, resolved)
  const recordsCanonicalReferencedRecords = WeakTupleMap.getOrInsertComputed(
    memo.canonicalReferencedRecordsByRecord,
    [resolved.entry.record],
    () => []
  )

  const equalCanonicalReferencedRecord = Arr.findFirst(
    recordsCanonicalReferencedRecords,
    (canonicalReferencedRecord) =>
      Equal.equals(canonicalReferencedRecord, recordsCurrentReferencedRecord)
  )
  const hasCanonicalReferencedRecord = Option.isSome(equalCanonicalReferencedRecord)
  if (hasCanonicalReferencedRecord) {
    return equalCanonicalReferencedRecord.value
  }

  recordsCanonicalReferencedRecords.push(recordsCurrentReferencedRecord)
  return recordsCurrentReferencedRecord
}

/**
 * Every record of `resolution` by its key, each as its canonical
 * referenced record ({@link canonicalReferencedRecordOf}).
 */
const referencedRecordsOf = (memo: Type, resolution: PlanResolution.Type): ReferencedRecords =>
  HashMap.fromIterable(
    resolution.map((resolved) => [
      RecordKeyed.keyOf(resolved),
      canonicalReferencedRecordOf(memo, resolved),
    ])
  )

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
  const referencedRecordsNamed = Arr.getSomes(
    decided.resolvedReferences.map((resolvedReference) =>
      namedRecordOf(referencedRecords, resolvedReference)
    )
  )
  return WeakTupleMap.getOrInsertComputed(
    memo.rowsFound,
    [decided, ...canonicalPossibleMerges, ...referencedRecordsNamed],
    () => AutomaticChoiceRecordRows.rowFromResolved(review, referencedRecords, decided)
  )
}

export { of, referencedRecordsOf, rowOf }
export type { Type }
