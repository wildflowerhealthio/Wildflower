/**
 * The walk in merge order: the entries of a plan taken in merge order of
 * their records (`IncomingRecord.inMergeOrder`), each beside the
 * contributions ahead of it. Several incoming records can merge into one
 * existing record. So what merging one would change depends on the
 * contributions ahead of it.
 *
 * @packageDocumentation
 */
import { Array as Arr, Option, Order } from 'effect'

import { PlanEntry, IncomingRecord } from '../domain/index.ts'
import * as Contributions from './contributions.ts'

/** An entry of a plan beside the contributions ahead of its record in merge order. */
interface EntryWithContributionsAhead {
  readonly entry: PlanEntry.Type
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
 * The plan entry `decide` makes of each of `values`, beside the
 * contributions ahead of it. `values` hold one value per record of a plan,
 * in plan order. They are decided in merge order: decoded records before
 * placeholders, each group in plan order. `decide` is handed the
 * contributions ahead of each value. The result is in plan order.
 *
 * @remarks
 * The order is `IncomingRecord.inMergeOrder`'s. After each entry is decided,
 * its record's contribution is added to the contributions ahead of the next
 * (`Contributions.contributionOf`, `Contributions.withContribution`). It contributes by the entry's
 * effective choice and brings the entry's resource as reviewed. So a
 * record's own contribution is never among those ahead of it.
 */
const walkInMergeOrder = <A extends { readonly record: IncomingRecord.Type }>(
  values: readonly A[],
  decide: (contributionsAhead: Contributions.Type, value: A) => PlanEntry.Type
): readonly EntryWithContributionsAhead[] => {
  /** The next value decided, and the contributions with its contribution added. */
  const decideNext = (
    contributionsAhead: Contributions.Type,
    { position, value }: InPlanOrder<A>
  ): [Contributions.Type, InPlanOrder<EntryWithContributionsAhead>] => {
    const entry = decide(contributionsAhead, value)
    const withEntryContribution = Option.match(
      Contributions.contributionOf(entry, PlanEntry.reviewedResourceOf(entry)),
      {
        onNone: () => contributionsAhead,
        onSome: (contribution) => Contributions.withContribution(contributionsAhead, contribution),
      }
    )
    return [withEntryContribution, { position, value: { entry, contributionsAhead } }]
  }
  const inMergeOrder = IncomingRecord.inMergeOrder(
    Arr.map(values, (value, position): InPlanOrder<A> => ({ position, value })),
    ({ value }) => value.record
  )
  const [, decided] = Arr.mapAccum(inMergeOrder, Contributions.empty, decideNext)
  return Arr.map(Arr.sort(decided, byPosition), ({ value }) => value)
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
  decide: (contributionsAhead: Contributions.Type, value: A) => PlanEntry.Type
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
