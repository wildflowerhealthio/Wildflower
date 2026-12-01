/**
 * The walk in merge order: the records of a plan taken in merge order
 * (`IncomingRecord.inMergeOrder`), each beside the contributions ahead of
 * it. Several incoming records can merge into one existing record. So what
 * merging one would change depends on the contributions ahead of it.
 *
 * @packageDocumentation
 */
import { Array as Arr, Order } from 'effect'

import * as IncomingRecord from '../4-group/incoming-record.ts'
import * as PlannedRecord from '../plan/planned-record.ts'
import * as Contributions from './contributions.ts'

/** A record of a plan beside the contributions ahead of it in merge order. */
interface PlannedWithContributionsAhead {
  readonly planned: PlannedRecord.Type
  readonly contributionsAhead: Contributions.Type
}

/** A value beside its position in plan order. */
interface InPlanOrder<A> {
  readonly position: number
  readonly value: A
}

/** In plan order: by position. */
const byPosition = Order.mapInput(Order.number, ({ position }: InPlanOrder<unknown>) => position)

/**
 * Each of `values` made a planned record by `decide`, beside the
 * contributions ahead of it. `values` hold one value per record of a plan,
 * in plan order. They are decided in merge order: decoded records before
 * placeholders, each group in plan order. `decide` is handed the
 * contributions ahead of each value. The result is in plan order.
 *
 * @remarks
 * The one place merge order is walked. After each record is decided, its
 * contribution is added to the contributions ahead of the next
 * (`Contributions.withContributionOf`). It contributes by its effective
 * choice and brings its resource as reviewed. So a record's own
 * contribution is never among those ahead of it.
 */
const walkInMergeOrder = <A extends { readonly record: IncomingRecord.Type }>(
  values: readonly A[],
  decide: (contributionsAhead: Contributions.Type, value: A) => PlannedRecord.Type
): readonly PlannedWithContributionsAhead[] => {
  /** The next value decided, and the contributions with its contribution added. */
  const decideNext = (
    contributionsAhead: Contributions.Type,
    { position, value }: InPlanOrder<A>
  ): [Contributions.Type, InPlanOrder<PlannedWithContributionsAhead>] => {
    const planned = decide(contributionsAhead, value)
    return [
      Contributions.withContributionOf(
        contributionsAhead,
        planned,
        PlannedRecord.reviewedResourceOf(planned)
      ),
      { position, value: { planned, contributionsAhead } },
    ]
  }
  const inMergeOrder = IncomingRecord.inMergeOrder(
    Arr.map(values, (value, position): InPlanOrder<A> => ({ position, value })),
    ({ value }) => value.record
  )
  const [, decided] = Arr.mapAccum(inMergeOrder, Contributions.empty, decideNext)
  return Arr.map(Arr.sort(decided, byPosition), ({ value }) => value)
}

/**
 * Each of `values` made a planned record by `decide`, in merge order, and
 * handed the contributions ahead of it. The planned records are in plan
 * order.
 *
 * @param values - One value per record, each holding its `record`, in plan
 *   order
 * @param decide - The record as planned, from the contributions ahead of it
 *   and its value
 *
 * @remarks
 * For choices decided during the walk (`suggestPlan`, `keepChoices`). What
 * a record contributes by the choice `decide` gives it is ahead of every
 * record after it in merge order.
 */
const decideInMergeOrder = <A extends { readonly record: IncomingRecord.Type }>(
  values: readonly A[],
  decide: (contributionsAhead: Contributions.Type, value: A) => PlannedRecord.Type
): readonly PlannedRecord.Type[] =>
  Arr.map(walkInMergeOrder(values, decide), ({ planned }) => planned)

/**
 * Each of `records` beside the contributions ahead of it in merge order.
 * `records` are the records of a plan, in plan order, and the result is in
 * that order too. Each record contributes by its effective choice.
 *
 * @remarks
 * For a plan whose choices are decided (`possibleMergesOf`,
 * `comparisonIn`).
 */
const contributionsAheadOfEach = (
  records: readonly PlannedRecord.Type[]
): readonly PlannedWithContributionsAhead[] =>
  walkInMergeOrder(records, (_contributionsAhead, planned) => planned)

export { contributionsAheadOfEach, decideInMergeOrder }
export type { PlannedWithContributionsAhead }
