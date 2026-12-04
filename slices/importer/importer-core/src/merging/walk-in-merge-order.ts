/**
 * The walk in merge order: the entries of a plan taken in merge order of
 * their records (`IncomingRecord.inMergeOrder`), each beside the
 * contributions ahead of it. Several incoming records can merge into one
 * existing record. So what merging one would change depends on the
 * contributions ahead of it.
 *
 * @packageDocumentation
 */
import { Array as Arr, Option, Order, pipe } from 'effect'

import { PlanEntry, IncomingRecord } from '../domain/index.ts'
import * as Contribution from './contribution.ts'
import * as ContributionsByExistingRecord from './contributions-by-existing-record.ts'

/** An entry of a plan beside the contributions ahead of its record in merge order. */
interface EntryWithContributionsAhead {
  readonly entry: PlanEntry.Type
  readonly contributionsAhead: ContributionsByExistingRecord.Type
}

/** A value beside its position in plan order. */
interface InPlanOrder<A> {
  readonly position: number
  readonly value: A
}

/** In plan order: by position. */
const byPosition = Order.mapInput(Order.number, ({ position }: InPlanOrder<unknown>) => position)

/**
 * The plan entry `decide` makes of each of `values`, beside the
 * contributions ahead of it. `values` hold one value per record of a plan,
 * in plan order. They are decided in merge order: decoded records before
 * placeholders, each group in plan order. `decide` is handed the
 * contributions ahead of each value. The result is in plan order.
 *
 * @remarks
 * The order is `IncomingRecord.inMergeOrder`'s. The walk starts with no
 * contributions and takes one step per value (`decideNext`). So a
 * record's own contribution is never among those ahead of it.
 */
const walkInMergeOrder = <A extends { readonly record: IncomingRecord.Type }>(
  values: readonly A[],
  decide: (contributionsAhead: ContributionsByExistingRecord.Type, value: A) => PlanEntry.Type
): readonly EntryWithContributionsAhead[] => {
  /**
   * One step of the walk. `value`'s entry is decided from the contributions
   * ahead of it. The contributions ahead of the next value are those, with
   * what this entry's record contributes added
   * (`Contribution.fromEntryIfMerge`): by the entry's effective choice,
   * bringing its resource as reviewed. When it contributes nothing, they
   * are unchanged.
   */
  const decideNext = (
    contributionsAhead: ContributionsByExistingRecord.Type,
    { position, value }: InPlanOrder<A>
  ): [
    contributionsAheadOfNext: ContributionsByExistingRecord.Type,
    decided: InPlanOrder<EntryWithContributionsAhead>,
  ] => {
    const entry = decide(contributionsAhead, value)
    const contributionsAheadOfNext = pipe(
      Contribution.fromEntryIfMerge(entry, PlanEntry.reviewedResourceOf(entry)),
      Option.map((contribution) =>
        ContributionsByExistingRecord.withContribution(contributionsAhead, contribution)
      ),
      Option.getOrElse(() => contributionsAhead)
    )
    return [contributionsAheadOfNext, { position, value: { entry, contributionsAhead } }]
  }
  const valuesInMergeOrder = IncomingRecord.inMergeOrder(
    Arr.map(values, (value, position): InPlanOrder<A> => ({ position, value })),
    ({ value }) => value.record
  )
  const [, decidedInMergeOrder] = Arr.mapAccum(
    valuesInMergeOrder,
    ContributionsByExistingRecord.empty,
    decideNext
  )
  return Arr.map(Arr.sort(decidedInMergeOrder, byPosition), ({ value }) => value)
}

/**
 * The plan entry `decide` makes of each of `values`. The values are decided
 * in merge order. `decide` is handed the contributions ahead of each one.
 * The entries come back in plan order.
 *
 * @param values - One value per record, each holding its `record`, in plan
 *   order
 * @param decide - The record's entry, from the contributions ahead of it
 *   and its value
 *
 * @remarks
 * For choices decided during the walk (`suggestPlan`, `keepChoices`). A
 * record's contribution, by the choice `decide` gives its entry, is among
 * the contributions ahead of every record after it.
 */
const decideInMergeOrder = <A extends { readonly record: IncomingRecord.Type }>(
  values: readonly A[],
  decide: (contributionsAhead: ContributionsByExistingRecord.Type, value: A) => PlanEntry.Type
): readonly PlanEntry.Type[] => Arr.map(walkInMergeOrder(values, decide), ({ entry }) => entry)

/**
 * Each of `entries` beside the contributions ahead of its record in merge
 * order. `entries` are the entries of a plan, in plan order, and the result
 * is in that order too. Each record contributes by its entry's effective
 * choice.
 *
 * @remarks
 * For a plan whose choices are decided (`possibleMergesOf`,
 * `possibleMergeIntoPicked`).
 */
const contributionsAheadOfEach = (
  entries: readonly PlanEntry.Type[]
): readonly EntryWithContributionsAhead[] =>
  walkInMergeOrder(entries, (_contributionsAhead, entry) => entry)

export { contributionsAheadOfEach, decideInMergeOrder }
export type { EntryWithContributionsAhead }
