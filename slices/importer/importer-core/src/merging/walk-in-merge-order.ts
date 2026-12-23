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
import { Array as Arr, HashMap, Option, Order, pipe } from 'effect'

import {
  type Contribution,
  ContributionsMemo,
  type FileSetMember,
  ImportPlan,
  IncomingRecord,
  type PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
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
 * One step of a walk in merge order. It takes what the walk has passed when
 * `value`'s turn comes, and gives what it has passed once `value` is too,
 * beside what the walk gives for `value`.
 */
type WalkStep<Passed, A, B> = (passed: Passed, value: A) => readonly [nextPassed: Passed, result: B]

/** What a walk deciding entries has passed when a record's turn comes. */
interface DecidedAhead {
  /** What has accumulated into records by the choices of the entries ahead. */
  readonly accumulatedIntoRecords: MergeSequencesByRecordMergedInto.Type
  /** The entries decided so far, by their record's key. */
  readonly entriesAhead: HashMap.HashMap<RecordKey.Type, PlanEntry.Type>
}

/** Nothing passed yet. */
const NOTHING_DECIDED: DecidedAhead = {
  accumulatedIntoRecords: MergeSequencesByRecordMergedInto.empty,
  entriesAhead: HashMap.empty(),
}

/**
 * The entry among `entriesAhead` of the incoming record `entry`'s choice
 * merges it into, while that one is saved as new
 * (`ImportPlan.entryMergedIntoOf`, before there is a plan).
 */
const entryAheadMergedIntoOf = (
  { entriesAhead }: DecidedAhead,
  entry: PlanEntry.Type
): Option.Option<PlanEntry.Type> =>
  RecordReviewed.effectiveChoiceOf(entry).pipe(
    Option.flatMap(RecordChoice.incomingKeyIfMerge),
    Option.flatMap((into) => HashMap.get(entriesAhead, into)),
    Option.filter(RecordReviewed.isSavedAsNew)
  )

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
 * starts with `nothingPassed`.
 *
 * @param valuesInPlanOrder - One value per record of a plan, each of a
 *   member of file sets, which is what merge order is read from
 * @param nothingPassed - What the walk has passed before the first value
 * @param step - What the walk gives for the next value, and what it has
 *   passed once that is passed too
 */
const walkInMergeOrder = <Passed, A extends FileSetMember.Type, B>(
  valuesInPlanOrder: readonly A[],
  nothingPassed: Passed,
  step: WalkStep<Passed, A, B>
): readonly B[] => {
  const positioned = Arr.map(valuesInPlanOrder, (value, planPosition) => ({ value, planPosition }))
  const positionedInMergeOrder = Arr.sortWith(
    positioned,
    ({ value }) => value,
    IncomingRecord.mergeOrder
  )
  const valuesInMergeOrder: readonly A[] = Arr.map(positionedInMergeOrder, ({ value }) => value)
  const [, resultsInMergeOrder] = Arr.mapAccum(valuesInMergeOrder, nothingPassed, step)
  return pipe(
    Arr.zip(positionedInMergeOrder, resultsInMergeOrder),
    Arr.sortWith(([{ planPosition }]) => planPosition, Order.number),
    Arr.map(([, result]) => result)
  )
}

/**
 * The plan entry `decideEntry` makes of each of `values`. The entries are
 * decided in merge order. `decideEntry` is handed the entries decided
 * ahead of each value and what those have accumulated into records
 * ({@link DecidedAhead}). The entries come back in plan order.
 *
 * @param contributionsMemo - The memo each entry's contribution is held in
 *   (`ContributionsMemo`), the one of the plan the entries make
 * @param values - One value per record, each of a member of file sets, in
 *   plan order
 * @param decideEntry - The record's entry, its choice decided, from what
 *   is decided ahead of it and its value
 *
 * @remarks
 * For choices decided during the walk (`suggestPlan`, `keepChoices`). A
 * record's contribution, by the choice `decideEntry` gives its entry, has
 * accumulated into records for every record after it, and never for
 * itself. A merge into another incoming record adds to it only when that
 * one is ahead and saved as new: whether a later one will be is not known
 * yet.
 */
const decideEntriesInMergeOrder = <A extends FileSetMember.Type>(
  contributionsMemo: ContributionsMemo.Type,
  values: readonly A[],
  decideEntry: (decidedAhead: DecidedAhead, value: A) => PlanEntry.Type
): readonly PlanEntry.Type[] => {
  /** The entry decided for `value` from what is decided ahead of it, which then gains it and its contribution. */
  const decideNext: WalkStep<DecidedAhead, A, PlanEntry.Type> = (decidedAhead, value) => {
    const entry = decideEntry(decidedAhead, value)
    const contributionIfMerge = ContributionsMemo.contributionIfMergeOf(
      contributionsMemo,
      entry,
      entryAheadMergedIntoOf(decidedAhead, entry)
    )
    return [
      {
        accumulatedIntoRecords: withContributionIfMerge(
          decidedAhead.accumulatedIntoRecords,
          contributionIfMerge
        ),
        entriesAhead: HashMap.set(decidedAhead.entriesAhead, RecordKeyed.keyOf(entry), entry),
      },
      entry,
    ]
  }
  return walkInMergeOrder(values, NOTHING_DECIDED, decideNext)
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
    MergeSequencesByRecordMergedInto.Type,
    PlanEntry.Type,
    EntryWithAccumulatedMergeSequences
  > = (accumulatedIntoRecords, entry) => [
    withContributionIfMerge(accumulatedIntoRecords, ImportPlan.contributionIfMergeOf(plan, entry)),
    { entry, accumulatedIntoRecords },
  ]
  return walkInMergeOrder(
    plan.entries,
    MergeSequencesByRecordMergedInto.empty,
    pairWithAccumulatedIntoRecords
  )
}

export { accumulatedIntoRecordsOfEach, decideEntriesInMergeOrder, entryAheadMergedIntoOf }
export type { DecidedAhead, EntryWithAccumulatedMergeSequences }
