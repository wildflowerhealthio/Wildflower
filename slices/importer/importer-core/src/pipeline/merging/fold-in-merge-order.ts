/**
 * A fold in merge order: the records of a plan taken in merge order, each
 * seeing the kept records as the records ahead of it leave them.
 *
 * @packageDocumentation
 */
import { Array as Arr, Order } from 'effect'

import * as IncomingRecord from '../4-group/incoming-record.ts'
import type * as PlannedRecord from '../plan/planned-record.ts'
import * as KeptRecords from './kept-records.ts'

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
 * @param values - One value per record, each holding its `record`, in plan
 *   order
 * @param step - From the kept records so far and one value, that record's
 *   result beside the record as planned, whose merge by its effective
 *   choice, its resource as reviewed (`KeptRecords.asReviewed`), the
 *   records after it see made
 *
 * @remarks
 * The one walk of a plan in merge order: suggesting a plan, the differences
 * of its records, and carrying choices onto it are each a step over it. The
 * kept records grow by one merge per record (`KeptRecords.withRecordChoice`),
 * and a record's own merge is never among those it sees.
 */
const foldInMergeOrder = <A extends { readonly record: IncomingRecord.Type }, B>(
  values: readonly A[],
  step: (keptSoFar: KeptRecords.Type, value: A) => readonly [B, PlannedRecord.Type]
): readonly B[] => {
  /** The next record's result, and the kept records with its merge made. */
  const stepNext = (
    keptRecords: KeptRecords.Type,
    { position, value }: InPlanOrder<A>
  ): [KeptRecords.Type, InPlanOrder<B>] => {
    const [result, planned] = step(keptRecords, value)
    return [
      KeptRecords.withRecordChoice(keptRecords, KeptRecords.asReviewed(planned)),
      { position, value: result },
    ]
  }
  const inMergeOrder = IncomingRecord.inMergeOrder(
    Arr.map(values, (value, position): InPlanOrder<A> => ({ position, value })),
    ({ value }) => value.record
  )
  const [, results] = Arr.mapAccum(inMergeOrder, KeptRecords.empty, stepNext)
  return Arr.map(Arr.sort(results, byPosition), ({ value }) => value)
}

export { foldInMergeOrder }
