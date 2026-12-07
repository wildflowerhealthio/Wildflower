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
import * as MergeSequencesByExistingRecord from './merge-sequences-by-existing-record.ts'

/** An entry of a plan beside the contributions ahead of its record in merge order. */
interface EntryWithContributionsAhead {
  readonly entry: PlanEntry.Type
  /**
   * What the records ahead of the entry's record in merge order contribute:
   * the contributions the walk had accumulated when it reached the entry.
   * The entry's own contribution is not among them.
   */
  readonly contributionsAhead: MergeSequencesByExistingRecord.Type
}

/**
 * One step of a walk in merge order. It takes the contributions accumulated
 * from the values before `value`, and gives those accumulated once `value`
 * is passed, beside what the walk gives for `value`.
 */
type WalkStep<A, B> = (
  accumulatedContributions: MergeSequencesByExistingRecord.Type,
  value: A
) => readonly [nextAccumulatedContributions: MergeSequencesByExistingRecord.Type, result: B]

/**
 * `accumulatedContributions` with what `entry`'s record contributes added
 * (`Contribution.fromEntryIfMerge`): by the entry's effective choice,
 * bringing its resource as reviewed. They are unchanged when it contributes
 * nothing.
 */
const withContributionOf = (
  accumulatedContributions: MergeSequencesByExistingRecord.Type,
  entry: PlanEntry.Type
): MergeSequencesByExistingRecord.Type =>
  pipe(
    Contribution.fromEntryIfMerge(entry, PlanEntry.reviewedResourceOf(entry)),
    Option.map((contribution) =>
      MergeSequencesByExistingRecord.withContribution(accumulatedContributions, contribution)
    ),
    Option.getOrElse(() => accumulatedContributions)
  )

/**
 * What `step` gives for each of `valuesInPlanOrder`, in plan order. The
 * values are taken in merge order: decoded records before placeholders,
 * each group in plan order (`IncomingRecord.inMergeOrder`). The walk starts
 * with no contributions accumulated.
 *
 * @param valuesInPlanOrder - One value per record of a plan, each holding
 *   its `record`
 * @param step - What the walk gives for the next value, and the
 *   contributions accumulated once it is passed
 */
const walkInMergeOrder = <A extends { readonly record: IncomingRecord.Type }, B>(
  valuesInPlanOrder: readonly A[],
  step: WalkStep<A, B>
): readonly B[] => {
  const positionedInMergeOrder = IncomingRecord.inMergeOrder(
    Arr.map(valuesInPlanOrder, (value, planPosition) => ({ value, planPosition })),
    ({ value }) => value.record
  )
  const valuesInMergeOrder: readonly A[] = Arr.map(positionedInMergeOrder, ({ value }) => value)
  const [, resultsInMergeOrder] = Arr.mapAccum(
    valuesInMergeOrder,
    MergeSequencesByExistingRecord.empty,
    step
  )
  return pipe(
    Arr.zip(positionedInMergeOrder, resultsInMergeOrder),
    Arr.sortWith(([{ planPosition }]) => planPosition, Order.number),
    Arr.map(([, result]) => result)
  )
}

/**
 * The plan entry `decideEntry` makes of each of `values`. The entries are
 * decided in merge order. `decideEntry` is handed the contributions ahead
 * of each value. The entries come back in plan order.
 *
 * @param values - One value per record, each holding its `record`, in plan
 *   order
 * @param decideEntry - The record's entry, its choice decided, from the
 *   contributions ahead of it and its value
 *
 * @remarks
 * For choices decided during the walk (`suggestPlan`, `keepChoices`). A
 * record's contribution, by the choice `decideEntry` gives its entry, is
 * among the contributions ahead of every record after it, and never among
 * those ahead of itself.
 */
const decideEntriesInMergeOrder = <A extends { readonly record: IncomingRecord.Type }>(
  values: readonly A[],
  decideEntry: (contributionsAhead: MergeSequencesByExistingRecord.Type, value: A) => PlanEntry.Type
): readonly PlanEntry.Type[] => {
  /** The entry decided for `value` from the contributions accumulated before it, which then gain its contribution. */
  const decideNext: WalkStep<A, PlanEntry.Type> = (accumulatedContributions, value) => {
    const entry = decideEntry(accumulatedContributions, value)
    return [withContributionOf(accumulatedContributions, entry), entry]
  }
  return walkInMergeOrder(values, decideNext)
}

/** `entry` beside the contributions accumulated before it, which then gain its contribution. */
const pairWithContributionsAhead: WalkStep<PlanEntry.Type, EntryWithContributionsAhead> = (
  accumulatedContributions,
  entry
) => [
  withContributionOf(accumulatedContributions, entry),
  { entry, contributionsAhead: accumulatedContributions },
]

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
): readonly EntryWithContributionsAhead[] => walkInMergeOrder(entries, pairWithContributionsAhead)

export { contributionsAheadOfEach, decideEntriesInMergeOrder }
export type { EntryWithContributionsAhead }
