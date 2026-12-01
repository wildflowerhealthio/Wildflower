/**
 * A fold in merge order: the records of a plan taken in merge order, each
 * handed the contributions ahead of it.
 *
 * @packageDocumentation
 */
import { Array as Arr, Order } from 'effect'

import * as IncomingRecord from '../4-group/incoming-record.ts'
import * as PlannedRecord from '../plan/planned-record.ts'
import * as Contributions from './contributions.ts'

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
 * each group in plan order), each handed the contributions ahead of it; the
 * results in plan order.
 *
 * @param values - One value per record, each holding its `record`, in plan
 *   order
 * @param step - From the contributions ahead and one value, that record's
 *   result beside the record as planned, whose contribution by its
 *   effective choice, bringing its resource as reviewed
 *   (`PlannedRecord.reviewedResourceOf`), the records after it are handed
 *
 * @remarks
 * The one walk of a plan in merge order: suggesting a plan, the differences
 * of its records, and carrying choices onto it are each a step over it. The
 * contributions grow by one per record that merges
 * (`Contributions.withContributionOf`), and a record's own contribution is
 * never among those ahead of it.
 */
const foldInMergeOrder = <A extends { readonly record: IncomingRecord.Type }, B>(
  values: readonly A[],
  step: (contributionsAhead: Contributions.Type, value: A) => readonly [B, PlannedRecord.Type]
): readonly B[] => {
  /** The next record's result, and the contributions with its contribution added. */
  const stepNext = (
    contributionsAhead: Contributions.Type,
    { position, value }: InPlanOrder<A>
  ): [Contributions.Type, InPlanOrder<B>] => {
    const [result, planned] = step(contributionsAhead, value)
    return [
      Contributions.withContributionOf(
        contributionsAhead,
        planned,
        PlannedRecord.reviewedResourceOf(planned)
      ),
      { position, value: result },
    ]
  }
  const inMergeOrder = IncomingRecord.inMergeOrder(
    Arr.map(values, (value, position): InPlanOrder<A> => ({ position, value })),
    ({ value }) => value.record
  )
  const [, results] = Arr.mapAccum(inMergeOrder, Contributions.empty, stepNext)
  return Arr.map(Arr.sort(results, byPosition), ({ value }) => value)
}

export { foldInMergeOrder }
