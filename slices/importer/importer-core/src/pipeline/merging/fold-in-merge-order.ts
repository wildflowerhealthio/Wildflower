/**
 * A fold in merge order: the records of a plan taken in merge order, each
 * seeing the kept records as the records ahead of it leave them.
 *
 * @packageDocumentation
 */
import { Array as Arr, Order } from 'effect'

import * as IncomingRecord from '../4-group/incoming-record.ts'
import * as KeptRecords from './kept-records.ts'

/**
 * One record's step of the fold: given the kept records as the records ahead
 * of it in merge order leave them and the record's `value`, the record's
 * result beside the record it merges in (`KeptRecords.MergingRecord`),
 * whose merge, by its choice, the records after it see made.
 */
type MergeStep<A, B> = (
  keptRecords: KeptRecords.Type,
  value: A
) => readonly [B, KeptRecords.MergingRecord]

/** A value beside its position in plan order. */
interface InPlanOrder<A> {
  readonly position: number
  readonly value: A
}

/** In plan order: by position. */
const byPosition = Order.mapInput(Order.number, ({ position }: InPlanOrder<unknown>) => position)

/**
 * `step` run over `values`, one per record of a plan in plan order, in merge
 * order (`IncomingRecord.inMergeOrder`: decoded records before placeholders,
 * each group in plan order), each handed the kept records as the merges of
 * the records ahead of it leave them; the results in plan order.
 *
 * @param values - One value per record, in plan order
 * @param recordOf - The record a value is of
 * @param step - Decides one record's result and the merge it makes
 *   ({@link MergeStep})
 *
 * @remarks
 * The one walk of a plan in merge order: suggesting a plan, the differences
 * of its records, and carrying choices onto it are each a step over it. The
 * kept records grow by one merge per record (`KeptRecords.withRecordChoice`),
 * and a record's own merge is never among those it sees.
 */
const foldInMergeOrder = <A, B>(
  values: readonly A[],
  recordOf: (value: A) => IncomingRecord.Type,
  step: MergeStep<A, B>
): readonly B[] => {
  /** The next record's result, and the kept records with its merge made. */
  const stepNext = (
    keptRecords: KeptRecords.Type,
    { position, value }: InPlanOrder<A>
  ): [KeptRecords.Type, InPlanOrder<B>] => {
    const [result, mergingRecord] = step(keptRecords, value)
    return [KeptRecords.withRecordChoice(keptRecords, mergingRecord), { position, value: result }]
  }
  const inMergeOrder = IncomingRecord.inMergeOrder(
    Arr.map(values, (value, position): InPlanOrder<A> => ({ position, value })),
    ({ value }) => recordOf(value)
  )
  const [, results] = Arr.mapAccum(inMergeOrder, KeptRecords.empty, stepNext)
  return Arr.map(Arr.sort(results, byPosition), ({ value }) => value)
}

export { foldInMergeOrder }
