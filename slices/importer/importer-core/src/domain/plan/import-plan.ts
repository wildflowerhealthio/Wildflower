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

/** `plan` with each entry of a record under one of `keys` replaced by what `modify` makes of it. */
const modifyEntries = ({
  plan,
  keys,
  modify,
}: {
  readonly plan: Type
  readonly keys: Iterable<RecordKey.Type>
  readonly modify: (entry: PlanEntry.Type) => PlanEntry.Type
}): Type => {
  const modified = HashSet.fromIterable(keys)
  return {
    ...plan,
    entries: plan.entries.map((entry) =>
      HashSet.has(modified, RecordKeyed.keyOf(entry)) ? modify(entry) : entry
    ),
  }
}

/** The existing record `entry`'s effective choice merges it into; `None` for any other choice and for no choice. */
const existingResourceIfMergeChosen = (entry: PlanEntry.Type): Option.Option<FhirResourceWithId> =>
  Option.flatMap(RecordReviewed.effectiveChoiceOf(entry), RecordChoice.existingIfMerge)

/**
 * Whether `entry`'s effective choice merges it into one of
 * `existingRecords`, each compared as one server record (`sameStoredResource`).
 */
const mergesIntoOneOf = ({
  entry,
  existingRecords,
}: {
  readonly entry: PlanEntry.Type
  readonly existingRecords: readonly FhirResourceWithId[]
}): boolean =>
  Option.exists(existingResourceIfMergeChosen(entry), (existing) =>
    existingRecords.some((existingRecord) => sameStoredResource(existingRecord, existing))
  )

/** Whether `left` and `right`, two entries of one record, contribute the same to the existing record they merge into (`ContributionsMemo.contributionIfMergeOf`, through `contributionsMemo`). */
const haveSameContribution = (
  contributionsMemo: ContributionsMemo.Type,
  left: PlanEntry.Type,
  right: PlanEntry.Type
): boolean =>
  left === right ||
  Equal.equals(
    ContributionsMemo.contributionIfMergeOf(contributionsMemo, left),
    ContributionsMemo.contributionIfMergeOf(contributionsMemo, right)
  )

/** The entries of `among` after `than` in merge order (`IncomingRecord.inMergeOrder`). */
const laterInMergeOrder = ({
  than,
  among,
}: {
  readonly than: PlanEntry.Type
  readonly among: readonly PlanEntry.Type[]
}): readonly PlanEntry.Type[] =>
  pipe(
    IncomingRecord.inMergeOrder(among),
    Arr.dropWhile((entry) => !RecordKeyed.sameKey(entry, than)),
    Arr.drop(1)
  )

/**
 * The keys of the records edited in `after` whose edit no longer starts
 * where it was made: each record later in merge order than a record whose
 * contribution changed from `before` to `after`, into an existing record
 * that record merged into before or merges into after.
 *
 * @remarks
 * An edit of a merge starts from the existing record with the records
 * ahead of it applied (`resourceEditStartsFrom`), so a change to what one
 * of those contributes moves where the edit starts.
 */
const keysWithEditStartMoved = ({
  before,
  after,
}: {
  readonly before: Type
  readonly after: Type
}): readonly RecordKey.Type[] =>
  Arr.flatMap(
    Arr.zip(before.entries, after.entries),
    ([entryBefore, entryAfter]: readonly [PlanEntry.Type, PlanEntry.Type]) => {
      if (haveSameContribution(before.contributionsMemo, entryBefore, entryAfter)) return []
      const existingBeforeAndAfter = [entryBefore, entryAfter].flatMap((entry) =>
        Option.toArray(existingResourceIfMergeChosen(entry))
      )
      return pipe(
        laterInMergeOrder({ than: entryAfter, among: after.entries }),
        Arr.filter(
          (later) =>
            RecordReviewed.isEdited(later) &&
            mergesIntoOneOf({ entry: later, existingRecords: existingBeforeAndAfter })
        ),
        Arr.map(RecordKeyed.keyOf)
      )
    }
  )

/**
 * `plan` with the reviewer's `choice` for every record under one of `keys`,
 * each edit removed whose start that moves: the record's own
 * (`PlanEntry.withChoice`), and each later record's into the same existing
 * record ({@link keysWithEditStartMoved}).
 */
const choose = (plan: Type, keys: Iterable<RecordKey.Type>, choice: RecordChoice.Type): Type => {
  const chosen = modifyEntries({
    plan,
    keys,
    modify: (entry) => PlanEntry.withChoice(entry, choice),
  })
  return modifyEntries({
    plan: chosen,
    keys: keysWithEditStartMoved({ before: plan, after: chosen }),
    modify: (entry) => PlanEntry.withEdit(entry, Option.none()),
  })
}

/**
 * `plan` with the reviewer's choice cleared for every record under one of
 * `keys`, back to its suggestion, each edit removed whose start that
 * moves: the record's own (`PlanEntry.withChoiceCleared`), and each later
 * record's into the same existing record ({@link keysWithEditStartMoved}).
 */
const reset = (plan: Type, keys: Iterable<RecordKey.Type>): Type => {
  const cleared = modifyEntries({ plan, keys, modify: PlanEntry.withChoiceCleared })
  return modifyEntries({
    plan: cleared,
    keys: keysWithEditStartMoved({ before: plan, after: cleared }),
    modify: (entry) => PlanEntry.withEdit(entry, Option.none()),
  })
}

/**
 * SKETCH (#1470). The record `entry`'s effective choice merges it into:
 *
 * - the server record, for a merge into an existing record;
 * - the new record of the entry under `into`, its resource as reviewed under
 *   its id if saved as new, for a merge into an incoming record whose own
 *   effective choice is save as new.
 *
 * `None` for every other choice, and for a merge into an incoming record
 * that is no longer saved as new. That last is the one definition of
 * disconnected: {@link isUndecided} reads such a record as undecided, so it
 * is listed as open and Import waits.
 *
 * @remarks
 * Derived, never stored. So saving the other record as new again puts the
 * merge back as it was, and no order of choices leaves a stale merge.
 */
declare const recordMergedIntoOf: (
  plan: Type,
  entry: PlanEntry.Type
) => Option.Option<FhirResourceWithId>

/** SKETCH (#1470). Whether `entry` has no choice in force: none made or suggested, or a merge into a record no longer saved as new. Replaces `RecordReviewed.isUndecided`, which can't see the other entry. */
declare const isUndecided: (plan: Type, entry: PlanEntry.Type) => boolean

/** `plan` with the entry of the record under `key` edited to `edit`, or its edit cleared by `None`. */
const setEdit = (plan: Type, key: RecordKey.Type, edit: Option.Option<FhirResource>): Type =>
  modifyEntries({ plan, keys: [key], modify: (entry) => PlanEntry.withEdit(entry, edit) })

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

export {
  choose,
  get,
  has,
  isUndecided,
  keysWithEditRemoved,
  make,
  recordMergedIntoOf,
  reset,
  setEdit,
  withEntries,
}
export type { Type }
