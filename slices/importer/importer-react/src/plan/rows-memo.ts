/**
 * A rows memo: what the plan page made of each record of one batch, for the
 * rows of Decided automatically and for the records a reference names, held
 * by the objects it was made from. A choice gives back the same object for
 * each record it changed nothing for, so the page makes again only what the
 * choice changed.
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
import { Array as Arr, type DateTime, HashMap } from 'effect'

import * as AutomaticChoiceRecordRows from './automatic-choice-records/automatic-choice-record-row/automatic-choice-record-rows.ts'
import {
  namedRecordOf,
  type ReferencedRecord,
  type ReferencedRecords,
  referencedRecordOf,
} from './wording/row-text.ts'

/**
 * The parts a possible merge is held by, each an object a choice that leaves
 * the merge alone gives back as it was: the existing record, that record
 * with what has accumulated into it applied, and the differences. How the
 * plan knows of the existing record is made again on every review, and is
 * read off the record's entry (`PlanEntry.existingRecordsOf`), which the key
 * holds already.
 */
type PossibleMergeParts = readonly [
  PossibleMerge['existing'],
  PossibleMerge['existingWithContributionsApplied'],
  PossibleMerge['differences'],
]

/**
 * The memo of one batch's rows, titled at `readAt`.
 *
 * - `referencedRecordsFound`: by a resolved record, the record as a reference
 *   names it ({@link referencedRecordsOf}).
 * - `rowsFound`: by a record decided automatically, the parts of each of its
 *   possible merges in order ({@link PossibleMergeParts}), then the records
 *   its references name, its row ({@link rowOf}).
 *
 * @remarks
 * Like the review's resolution memo, a value filled as it is read: a
 * resolved record, a possible merge's parts and a referenced record are
 * never changed once made, and the same ones always give the same value.
 * A possible merge is held by its parts, not itself: a choice gives every
 * record a new list of possible merges, equal to the one before when the
 * choice left them alone (`Equal.equals`), so a row held from an earlier
 * review holds possible merges equal to this review's. A row is held by
 * the records its references name too: its detail shows each one's title,
 * and an edit that renames a record leaves where a reference to it lands,
 * so a record that references it resolves as the object it was. What a row
 * reads besides them is the batch's: its file sets and who references each record,
 * which a read again may change, and when it was first read, which a read
 * again keeps. A read again resolves every record through a new resolution
 * memo, so as new objects, and nothing held before it is given back. So
 * `readAt` is in no key: the memo is made with it ({@link of}).
 */
interface Type {
  readonly readAt: DateTime.Zoned
  readonly referencedRecordsFound: WeakTupleMap.Type<
    readonly [PlanResolution.ResolvedRecord],
    ReferencedRecord
  >
  readonly rowsFound: WeakTupleMap.Type<
    readonly [
      AutomaticChoiceRecordRows.DecidedRecord,
      ...(PossibleMergeParts[number] | ReferencedRecord)[],
    ],
    AutomaticChoiceRecordRows.Row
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
  referencedRecordsFound: WeakTupleMap.make(),
  rowsFound: WeakTupleMap.make(),
})

/**
 * Every record of `resolution` by its key, each as `memo` holds it
 * (`referencedRecordOf`, titled at the memo's `readAt`), made and held
 * there when it holds none.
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

/** The parts `possibleMerge` is held by in a row's key ({@link PossibleMergeParts}). */
const partsOf = ({
  existing,
  existingWithContributionsApplied,
  differences,
}: PossibleMerge): PossibleMergeParts => [existing, existingWithContributionsApplied, differences]

/**
 * The row of `decided`, a record of `review` decided automatically
 * (`AutomaticChoiceRecordRows.rowFromResolved`), as `memo` holds it by
 * `decided`, the parts of its possible merges and the records its
 * references name in `referencedRecords`; made and held there when it holds
 * none.
 */
const rowOf = (
  memo: Type,
  review: AutomaticChoiceRecordRows.ReviewedRecords,
  referencedRecords: ReferencedRecords,
  decided: AutomaticChoiceRecordRows.DecidedRecord
): AutomaticChoiceRecordRows.Row =>
  WeakTupleMap.getOrInsertComputed(
    memo.rowsFound,
    [
      decided,
      ...possibleMergesOfRecord(review.possibleMerges, RecordKeyed.keyOf(decided)).flatMap(partsOf),
      ...Arr.getSomes(
        decided.resolvedReferences.map((resolvedReference) =>
          namedRecordOf(referencedRecords, resolvedReference)
        )
      ),
    ],
    () => AutomaticChoiceRecordRows.rowFromResolved(review, referencedRecords, decided)
  )

export { of, referencedRecordsOf, rowOf }
export type { Type }
