/**
 * An import plan: one entry per record of an import, over every file that
 * brought it, each holding a choice suggested from what the server holds and
 * changed by the reviewer.
 *
 * @packageDocumentation
 */
import {
  type FhirResource,
  type FhirResourceWithId,
  sameStoredResource,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Equal, HashSet, Option, pipe } from 'effect'

import type * as ExternalReferenceExactMatches from '../candidates/external-reference-exact-matches.ts'
import type * as DifferencesMemo from '../differences/differences-memo.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import type * as RecordReferences from '../records/record-references.ts'
import * as ContributionsMemo from './contributions-memo.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as RecordReviewed from './record-reviewed.ts'

/**
 * One entry per record of an import, in plan order, each holding what the
 * server holds of its record. Beside them: the references between the records
 * (`groupFileSetRecords`), the differences memo their references are
 * compared by (`DifferencesMemo`), the contributions memo their merges are
 * applied through (`ContributionsMemo`), and each external reference beside
 * the server records found for its target.
 *
 * @remarks
 * Plan order is the order the records' first file-set records came in. The record
 * references depend on the records alone. The differences memo depends on
 * what Find candidates gave. Neither depends on a choice.
 *
 * The one rule a caller of {@link make} keeps: `differencesMemo` is the memo
 * made from the records with candidates its entries were suggested from
 * (`DifferencesMemo.make`). Every difference in the plan is measured by it.
 * Outside tests, `suggestPlan` is where a plan is made, and it keeps that
 * rule. Every copy of a plan (`choose`, `reset`, `setEdit`, `withEntries`)
 * shares both memos, and a read again makes new ones. They are the two
 * mutable values a plan holds (`DifferencesMemo.Type`,
 * `ContributionsMemo.Type`).
 */
interface Type {
  readonly entries: readonly PlanEntry.Type[]
  readonly recordReferences: RecordReferences.Type
  readonly differencesMemo: DifferencesMemo.Type
  readonly contributionsMemo: ContributionsMemo.Type
  readonly externalReferenceExactMatches: ExternalReferenceExactMatches.Type
}

/**
 * The plan of `entries`, in plan order, beside the references between their
 * records (`recordReferences`), the differences memo their differences are
 * measured by (`differencesMemo`), the contributions memo their merges are
 * applied through (`contributionsMemo`) and the import's
 * `externalReferenceExactMatches`, one entry per `recordReferences`' external
 * reference.
 *
 * @remarks
 * The caller keeps one rule: `differencesMemo` is the memo made from the
 * records with candidates these entries were suggested from (`DifferencesMemo.make`).
 * A memo made from other records gives wrong differences. Outside tests,
 * `suggestPlan` is where a plan is made.
 */
const make = ({
  entries,
  recordReferences,
  differencesMemo,
  contributionsMemo,
  externalReferenceExactMatches,
}: Type): Type => ({
  entries,
  recordReferences,
  differencesMemo,
  contributionsMemo,
  externalReferenceExactMatches,
})

/**
 * `plan` with `entries` in place of its own, each the entry of `plan` for
 * the same record, in plan order, maybe with another choice. Its references,
 * memos and external reference exact matches stay as they are.
 */
const withEntries = (plan: Type, entries: readonly PlanEntry.Type[]): Type => ({
  ...plan,
  entries,
})

/** The entry of `plan` for the record under `key`. */
const get = (plan: Type, key: RecordKey.Type): Option.Option<PlanEntry.Type> =>
  Arr.findFirst(plan.entries, (entry) => RecordKeyed.sameKey(entry, key))

/** Whether `plan` holds an entry for the record under `key`. */
const has = (plan: Type, key: RecordKey.Type): boolean =>
  Arr.some(plan.entries, (entry) => RecordKeyed.sameKey(entry, key))

/** `plan` with `f` applied to the entry of each record under one of `keys`. */
const modifyEntries = (
  plan: Type,
  keys: Iterable<RecordKey.Type>,
  f: (entry: PlanEntry.Type) => PlanEntry.Type
): Type => {
  const modified = HashSet.fromIterable(keys)
  return {
    ...plan,
    entries: plan.entries.map((entry) =>
      HashSet.has(modified, RecordKeyed.keyOf(entry)) ? f(entry) : entry
    ),
  }
}

/** The existing record `entry`'s effective choice merges it into; `None` for any other choice and for no choice. */
const existingMergedIntoBy = (entry: PlanEntry.Type): Option.Option<FhirResourceWithId> =>
  Option.flatMap(RecordReviewed.effectiveChoiceOf(entry), RecordChoice.existingIfMerge)

/**
 * `changed`, a plan made from `plan` by a choice or a reset, with the edit
 * removed of every record after a changed record in merge order
 * (`IncomingRecord.inMergeOrder`) that merges into an existing record the
 * changed record merged into or now merges into (`sameStoredResource`),
 * when the changed record's contribution changes
 * (`ContributionsMemo.contributionIfMergeOf`).
 *
 * @remarks
 * An edit of a merge starts from the existing record with the records
 * ahead of it applied (`resourceEditStartsFrom`), so a change to what one
 * of those contributes moves where the edit starts.
 */
const withLaterEditsIntoChangedMergesRemoved = (plan: Type, changed: Type): Type => {
  /** Whether a record's contribution differs between `before` and `after`, its entries before and after the change. */
  const isContributionChanged = (before: PlanEntry.Type, after: PlanEntry.Type): boolean =>
    before !== after &&
    !Equal.equals(
      ContributionsMemo.contributionIfMergeOf(plan.contributionsMemo, before),
      ContributionsMemo.contributionIfMergeOf(plan.contributionsMemo, after)
    )
  const entriesInMergeOrder = IncomingRecord.inMergeOrder(changed.entries)
  const keysWithEditRemoved = Arr.flatMap(
    Arr.zip(plan.entries, changed.entries),
    ([before, after]) => {
      if (!isContributionChanged(before, after)) return []
      const existingRecordsTouched = [before, after].flatMap((entry) =>
        Option.toArray(existingMergedIntoBy(entry))
      )
      return pipe(
        entriesInMergeOrder,
        Arr.dropWhile((entry) => !RecordKeyed.sameKey(entry, after)),
        Arr.drop(1),
        Arr.filter(
          (entry) =>
            RecordReviewed.isEdited(entry) &&
            Option.exists(existingMergedIntoBy(entry), (existing) =>
              existingRecordsTouched.some((touched) => sameStoredResource(touched, existing))
            )
        ),
        Arr.map(RecordKeyed.keyOf)
      )
    }
  )
  return modifyEntries(changed, keysWithEditRemoved, (entry) =>
    PlanEntry.withEdit(entry, Option.none())
  )
}

/**
 * `plan` with the reviewer's `choice` for every record under one of `keys`,
 * each edit removed whose start that moves: the record's own
 * (`PlanEntry.withChoice`), and each later record's into the same existing
 * record ({@link withLaterEditsIntoChangedMergesRemoved}).
 */
const choose = (plan: Type, keys: Iterable<RecordKey.Type>, choice: RecordChoice.Type): Type =>
  withLaterEditsIntoChangedMergesRemoved(
    plan,
    modifyEntries(plan, keys, (entry) => PlanEntry.withChoice(entry, choice))
  )

/**
 * `plan` with the reviewer's choice cleared for every record under one of
 * `keys`, back to its suggestion, each edit removed whose start that
 * moves: the record's own (`PlanEntry.withChoiceCleared`), and each later
 * record's into the same existing record
 * ({@link withLaterEditsIntoChangedMergesRemoved}).
 */
const reset = (plan: Type, keys: Iterable<RecordKey.Type>): Type =>
  withLaterEditsIntoChangedMergesRemoved(
    plan,
    modifyEntries(plan, keys, PlanEntry.withChoiceCleared)
  )

/** `plan` with the entry of the record under `key` edited to `edit`, or its edit cleared by `None`. */
const setEdit = (plan: Type, key: RecordKey.Type, edit: Option.Option<FhirResource>): Type =>
  modifyEntries(plan, [key], (entry) => PlanEntry.withEdit(entry, edit))

/**
 * The keys of the records edited in `before` whose edit `after`, the plan
 * after a change, no longer holds: the edits the change removes. A choice
 * removes an edit when it moves where the edit starts: the record's own
 * choice (`PlanEntry.withChoice`), or what a record ahead of it contributes
 * to the existing record it merges into (`choose`).
 */
const keysWithEditRemoved = ({
  before,
  after,
}: {
  readonly before: Type
  readonly after: Type
}): readonly RecordKey.Type[] =>
  Arr.filterMap(before.entries, (entry) => {
    const key = RecordKeyed.keyOf(entry)
    return RecordReviewed.isEdited(entry) &&
      Option.exists(get(after, key), (changed) => !RecordReviewed.isEdited(changed))
      ? Option.some(key)
      : Option.none()
  })

export { choose, get, has, keysWithEditRemoved, make, reset, setEdit, withEntries }
export type { Type }
