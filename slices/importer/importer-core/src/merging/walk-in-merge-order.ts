/**
 * The walk in merge order: the entries of a plan taken in merge order of
 * their records (`IncomingRecord.mergeOrder`), each beside what has
 * accumulated into records when its record's turn comes
 * (`EntryWithAccumulatedMergeSequences`). Several incoming records can
 * merge into one existing record. So what merging one would change depends
 * on what has accumulated into that record.
 *
 * @packageDocumentation
 */
import { Array as Arr, Option, Order, pipe } from 'effect'

import {
  type Contribution,
  ContributionsMemo,
  type FileSetMember,
  ImportPlan,
  IncomingRecord,
  type PlanEntry,
} from '../domain/index.ts'
import * as MergeSequencesByRecordMergedInto from './merge-sequences-by-record-merged-into.ts'

/** An entry of a plan beside what has accumulated into records when its record's turn comes. */
interface EntryWithAccumulatedMergeSequences {
  readonly entry: PlanEntry.Type
  /**
   * Records merge one at a time, in merge order. What has accumulated into
   * records when a record's turn comes is, for each existing record, the
   * merge sequence of the records that merged into it first. The record's
   * own contribution is in none of them.
   */
  readonly accumulatedIntoRecords: MergeSequencesByRecordMergedInto.Type
}

/**
 * SKETCH (#1470). What `decideEntriesInMergeOrder` hands `decideEntry` in
 * place of `accumulatedIntoRecords` alone: the entries decided so far too, so
 * that a suggestion can read whether a record ahead is saved as new. A
 * suggested merge into one then counts among what has accumulated, which a
 * merge into an incoming record does not today.
 */
interface DecidedAhead {
  readonly accumulatedIntoRecords: MergeSequencesByRecordMergedInto.Type
  readonly entriesAhead: HashMap.HashMap<RecordKey.Type, PlanEntry.Type>
}

/**
 * One step of a walk in merge order. It takes what has accumulated into
 * records when `value`'s turn comes, and gives what has accumulated once
 * `value` is passed, beside what the walk gives for `value`.
 */
type WalkStep<A, B> = (
  accumulatedIntoRecords: MergeSequencesByRecordMergedInto.Type,
  value: A
) => readonly [nextAccumulatedIntoRecords: MergeSequencesByRecordMergedInto.Type, result: B]

/**
 * `accumulatedIntoRecords` with `contributionIfMerge` added, what the record
 * whose turn it is contributes; unchanged when it contributes nothing.
 */
const withContributionIfMerge = (
  accumulatedIntoRecords: MergeSequencesByRecordMergedInto.Type,
  contributionIfMerge: Option.Option<Contribution.Type>
): MergeSequencesByRecordMergedInto.Type =>
  pipe(
    contributionIfMerge,
    Option.map((contribution) =>
      MergeSequencesByRecordMergedInto.withContribution(accumulatedIntoRecords, contribution)
    ),
    Option.getOrElse(() => accumulatedIntoRecords)
  )

/**
 * What `step` gives for each of `valuesInPlanOrder`, in plan order. The
 * values are taken in merge order (`IncomingRecord.inMergeOrder`). The walk
 * starts with nothing accumulated into records.
 *
 * @param valuesInPlanOrder - One value per record of a plan, each of a
 *   member of file sets, which is what merge order is read from
 * @param step - What the walk gives for the next value, and what has
 *   accumulated into records once it is passed
 */
const walkInMergeOrder = <A extends FileSetMember.Type, B>(
  valuesInPlanOrder: readonly A[],
  step: WalkStep<A, B>
): readonly B[] => {
  const positioned = Arr.map(valuesInPlanOrder, (value, planPosition) => ({ value, planPosition }))
  const positionedInMergeOrder = Arr.sortWith(
    positioned,
    ({ value }) => value,
    IncomingRecord.mergeOrder
  )
  const valuesInMergeOrder: readonly A[] = Arr.map(positionedInMergeOrder, ({ value }) => value)
  const [, resultsInMergeOrder] = Arr.mapAccum(
    valuesInMergeOrder,
    MergeSequencesByRecordMergedInto.empty,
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
 * decided in merge order. `decideEntry` is handed what has accumulated
 * into records when each value's turn comes. The entries come back in plan
 * order.
 *
 * @param contributionsMemo - The memo each entry's contribution is held in
 *   (`ContributionsMemo`), the one of the plan the entries make
 * @param values - One value per record, each of a member of file sets, in
 *   plan order
 * @param decideEntry - The record's entry, its choice decided, from what
 *   has accumulated into records and its value
 *
 * @remarks
 * For choices decided during the walk (`suggestPlan`, `keepChoices`). A
 * record's contribution, by the choice `decideEntry` gives its entry, has
 * accumulated into records for every record after it, and never for
 * itself. That is so of a merge into an existing record alone: which other
 * incoming records are saved as new is not known while they are decided, so
 * a merge into one adds nothing here.
 */
const decideEntriesInMergeOrder = <A extends FileSetMember.Type>(
  contributionsMemo: ContributionsMemo.Type,
  values: readonly A[],
  decideEntry: (
    accumulatedIntoRecords: MergeSequencesByRecordMergedInto.Type,
    value: A
  ) => PlanEntry.Type
): readonly PlanEntry.Type[] => {
  /** The entry decided for `value` from what has accumulated into records, which then gains its contribution. */
  const decideNext: WalkStep<A, PlanEntry.Type> = (accumulatedIntoRecords, value) => {
    const entry = decideEntry(accumulatedIntoRecords, value)
    return [
      withContributionIfMerge(
        accumulatedIntoRecords,
        ContributionsMemo.contributionIfMergeOf(contributionsMemo, entry, Option.none())
      ),
      entry,
    ]
  }
  return walkInMergeOrder(values, decideNext)
}

/**
 * Each entry of `plan` beside what has accumulated into records when its
 * record's turn comes, in plan order. Each record contributes by its
 * entry's effective choice, the contribution `plan`'s contributions memo
 * holds for it (`ImportPlan.contributionIfMergeOf`). So from one walk to the
 * next, the merge sequences ahead of a record are made of the same
 * contributions while their entries, and the incoming records they merge
 * into, are the same.
 *
 * @remarks
 * For a plan whose choices are decided (`possibleMergesOf`,
 * `possibleMergeIntoPicked`).
 */
const accumulatedIntoRecordsOfEach = (
  plan: ImportPlan.Type
): readonly EntryWithAccumulatedMergeSequences[] => {
  /** `entry` beside what has accumulated into records at its turn, which then gains its contribution. */
  const pairWithAccumulatedIntoRecords: WalkStep<
    PlanEntry.Type,
    EntryWithAccumulatedMergeSequences
  > = (accumulatedIntoRecords, entry) => [
    withContributionIfMerge(accumulatedIntoRecords, ImportPlan.contributionIfMergeOf(plan, entry)),
    { entry, accumulatedIntoRecords },
  ]
  return walkInMergeOrder(plan.entries, pairWithAccumulatedIntoRecords)
}

export { accumulatedIntoRecordsOfEach, decideEntriesInMergeOrder }
export type { EntryWithAccumulatedMergeSequences }
