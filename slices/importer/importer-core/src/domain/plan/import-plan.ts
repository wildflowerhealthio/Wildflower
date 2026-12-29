import type { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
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
import { Array as Arr, Data, Equal, HashSet, Option, pipe } from 'effect'

import type * as LogicalReferenceMap from '../candidates/logical-reference-map.ts'
import type * as DifferencesMemo from '../differences/differences-memo.ts'
import * as IncomingRecord from '../records/incoming-record.ts'
import type * as RecordKey from '../records/record-key.ts'
import * as RecordKeyed from '../records/record-keyed.ts'
import type * as RecordReferences from '../records/record-references.ts'
import type * as Contribution from './contribution.ts'
import * as ContributionsMemo from './contributions-memo.ts'
import * as PlanEntry from './plan-entry.ts'
import * as RecordChoice from './record-choice.ts'
import * as RecordReviewed from './record-reviewed.ts'

/**
 * One entry per record of an import, in plan order, each holding its
 * record's suggestion and, in it, the server records matched to the
 * record. Beside them: the references between the records
 * (`groupFileSetRecords`), the differences memo their references are
 * compared by (`DifferencesMemo`), the contributions memo their merges are
 * applied through (`ContributionsMemo`), and each external reference beside
 * the server records matched to its target.
 *
 * @remarks
 * Plan order is the order the records' first file-set records came in. The record
 * references depend on the records alone. The differences memo depends on
 * the records and their matches. Neither depends on a choice.
 *
 * Every difference in the plan is measured by `differencesMemo`, which
 * {@link make}'s caller makes from the right records. Every copy of a plan
 * (`choose`, `reset`, `setEdit`, `withEntries`) shares both memos, and a
 * read again makes new ones. They are the two mutable values a plan holds
 * (`DifferencesMemo.Type`, `ContributionsMemo.Type`).
 */
interface Type {
  readonly entries: readonly PlanEntry.Type[]
  readonly recordReferences: RecordReferences.Type
  readonly differencesMemo: DifferencesMemo.Type
  readonly contributionsMemo: ContributionsMemo.Type
  readonly externalReferenceTargetMatches: LogicalReferenceMap.Type<readonly ResourceMatch.Type[]>
}

/**
 * The plan of `entries`, in plan order, beside the references between their
 * records (`recordReferences`), the differences memo their differences are
 * measured by (`differencesMemo`), the contributions memo their merges are
 * applied through (`contributionsMemo`) and the import's
 * `externalReferenceTargetMatches`, one entry per `recordReferences`' external
 * reference.
 *
 * @remarks
 * The caller keeps one rule: `differencesMemo` is the memo made from the
 * records with matches these entries were suggested from (`DifferencesMemo.make`).
 * A memo made from other records gives wrong differences. Outside tests,
 * `suggestPlan` is where a plan is made.
 */
const make = ({
  entries,
  recordReferences,
  differencesMemo,
  contributionsMemo,
  externalReferenceTargetMatches,
}: Type): Type => ({
  entries,
  recordReferences,
  differencesMemo,
  contributionsMemo,
  externalReferenceTargetMatches,
})

/**
 * `plan` with `entries` in place of its own, each the entry of `plan` for
 * the same record, in plan order, maybe with another choice. Its references,
 * memos and external reference target matches stay as they are.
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

/** The entry `entry`'s choice merges its record into, saved as new or not; `None` for every choice but a merge into an incoming record. */
const entryChosenToMergeIntoOf = (
  plan: Type,
  entry: PlanEntry.Type
): Option.Option<PlanEntry.Type> =>
  pipe(
    RecordReviewed.effectiveChoiceOf(entry),
    Option.flatMap(RecordChoice.incomingKeyIfMerge),
    Option.flatMap((into) => get(plan, into))
  )

/**
 * The entry of the record saved as new that `entry`'s record merges into:
 * the one under its choice's `into`, while that one is saved as new. `None`
 * when that one is not, and for every choice but a merge into an incoming
 * record.
 *
 * @remarks
 * The one definition of whether a merge into an incoming record is in force.
 * It is read from the plan and never stored: once the other record is saved
 * as new again, the merge is back as it was. So a merge never goes into a
 * record that is itself merged, and no order of choices leaves a stale one.
 */
const entryMergedIntoOf = (plan: Type, entry: PlanEntry.Type): Option.Option<PlanEntry.Type> =>
  Option.filter(entryChosenToMergeIntoOf(plan, entry), RecordReviewed.isSavedAsNew)

/**
 * The entry `entry`'s choice merges its record into, while that one is not
 * saved as new: the merge is not in force ({@link entryMergedIntoOf}), and
 * this is why nothing is decided for the record. `None` for a merge in
 * force, and for every other choice.
 */
const entryMergedIntoIfNotSavedAsNew = (
  plan: Type,
  entry: PlanEntry.Type
): Option.Option<PlanEntry.Type> =>
  Option.filter(
    entryChosenToMergeIntoOf(plan, entry),
    (mergedInto) => !RecordReviewed.isSavedAsNew(mergedInto)
  )

/** The record `entry` merges into in force ({@link entryMergedIntoOf}), as reviewed under its id if saved as new (`ContributionsMemo.newRecordOf`). */
const newRecordMergedIntoOf = (
  plan: Type,
  entry: PlanEntry.Type
): Option.Option<FhirResourceWithId> =>
  Option.map(entryMergedIntoOf(plan, entry), (mergedInto) =>
    ContributionsMemo.newRecordOf(plan.contributionsMemo, mergedInto)
  )

/**
 * The record `entry`'s effective choice merges it into: the server record of
 * a merge into an existing record, or the new record of one into an incoming
 * record in force ({@link newRecordMergedIntoOf}). `None` for every other
 * choice, and for a merge no longer in force.
 */
const recordMergedIntoOf = (plan: Type, entry: PlanEntry.Type): Option.Option<FhirResourceWithId> =>
  pipe(
    RecordReviewed.effectiveChoiceOf(entry),
    Option.flatMap(RecordChoice.existingIfMerge),
    Option.orElse(() => newRecordMergedIntoOf(plan, entry))
  )

/**
 * `entry`'s effective choice (`RecordReviewed.effectiveChoiceOf`) while it is
 * in force: every choice is, but a merge into an incoming record no longer
 * saved as new ({@link entryMergedIntoOf}).
 */
const choiceInForceOf = (plan: Type, entry: PlanEntry.Type): Option.Option<RecordChoice.Type> =>
  Option.filter(
    RecordReviewed.effectiveChoiceOf(entry),
    (choice) =>
      !RecordChoice.is('MergeIntoIncomingRecord')(choice) ||
      Option.isSome(entryMergedIntoOf(plan, entry))
  )

/** Whether `entry`'s record has no choice in force ({@link choiceInForceOf}), which blocks the write. */
const isUndecided = (plan: Type, entry: PlanEntry.Type): boolean =>
  Option.isNone(choiceInForceOf(plan, entry))

/**
 * The id `entry`'s choice adds its record under: the one of the record it
 * merges into ({@link recordMergedIntoOf}), or its `idIfSavedAsNew` for save
 * as new. `None` for don't add, and for no choice in force.
 *
 * @remarks
 * Read off the plan's choices alone, so every record's id is known before
 * any record lands, and a landed record's choice writes or links under the
 * same id. A record left out as unneeded keeps this id, though it is
 * neither written nor linked.
 */
const idIfAdded = (plan: Type, entry: PlanEntry.Type): Option.Option<string> =>
  RecordReviewed.isSavedAsNew(entry)
    ? Option.some(PlanEntry.idIfSavedAsNew(entry))
    : Option.map(recordMergedIntoOf(plan, entry), ({ id }) => id)

/**
 * SKETCH (#1470). The entry of `plan` whose record is saved as new under
 * `literalReference`; `None` for a server record's. How a match says it is
 * another record of the import (`PlanEntry.matchesOf`): the page then shows
 * that record as it is reviewed now, not as it was when matched.
 */
declare const entrySavedAsNewUnder: (
  plan: Type,
  literalReference: string
) => Option.Option<PlanEntry.Type>

/** What `entry`'s record contributes to the record it merges into, through the memo `plan` holds (`ContributionsMemo.contributionIfMergeOf`, {@link entryMergedIntoOf}). */
const contributionIfMergeOf = (
  plan: Type,
  entry: PlanEntry.Type
): Option.Option<Contribution.Type> =>
  ContributionsMemo.contributionIfMergeOf(
    plan.contributionsMemo,
    entry,
    entryMergedIntoOf(plan, entry)
  )

/** A plan before a change of the reviewer's and after it: the same records, in the same order. */
interface PlanChange {
  readonly before: Type
  readonly after: Type
}

/** One record's entry in the plan before a change and in the plan after it. */
interface EntryChange {
  readonly entryBefore: PlanEntry.Type
  readonly entryAfter: PlanEntry.Type
}

/** Every record's entry before and after `change`, in plan order. */
const entryChangesOf = ({ before, after }: PlanChange): readonly EntryChange[] =>
  Arr.zipWith(before.entries, after.entries, (entryBefore, entryAfter) => ({
    entryBefore,
    entryAfter,
  }))

/**
 * The records whose choice or edit, or that of the record they merge into,
 * `change` may change: every one whose entry it replaces, and every one whose
 * choice merges it into an incoming record, whose entry stays the same
 * object when the other's changes.
 */
const entryChangesToCompareOf = (change: PlanChange): readonly EntryChange[] =>
  entryChangesOf(change).filter(
    ({ entryBefore, entryAfter }) =>
      entryBefore !== entryAfter ||
      Option.exists(
        RecordReviewed.effectiveChoiceOf(entryAfter),
        RecordChoice.is('MergeIntoIncomingRecord')
      )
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
 * The keys of the records edited after `change` whose edit no longer starts
 * where it was made since what a record ahead of it contributes changed:
 * each record later in merge order than one whose contribution changed,
 * into a record that one merged into before or merges into after.
 *
 * @remarks
 * An edit of a merge starts from the record merged into with the records
 * ahead of it applied (`resourceEditStartsFrom`), so a change to what one
 * of those contributes moves where the edit starts.
 */
const keysWithRecordAheadChanged = (change: PlanChange): readonly RecordKey.Type[] =>
  Arr.flatMap(entryChangesToCompareOf(change), ({ entryBefore, entryAfter }) => {
    const { before, after } = change
    const contributesTheSame = Equal.equals(
      contributionIfMergeOf(before, entryBefore),
      contributionIfMergeOf(after, entryAfter)
    )
    if (contributesTheSame) return []
    const mergedIntoBeforeOrAfter = [
      ...Option.toArray(recordMergedIntoOf(before, entryBefore)),
      ...Option.toArray(recordMergedIntoOf(after, entryAfter)),
    ]
    return pipe(
      laterInMergeOrder({ than: entryAfter, among: after.entries }),
      Arr.filter(
        (later) =>
          RecordReviewed.isEdited(later) &&
          Option.exists(recordMergedIntoOf(after, later), (into) =>
            mergedIntoBeforeOrAfter.some((record) => sameStoredResource(record, into))
          )
      ),
      Arr.map(RecordKeyed.keyOf)
    )
  })

/**
 * The keys of the records edited after `change` whose edit no longer starts
 * where it was made since the incoming record they merge into changed: it is
 * edited, or its merge is in force before or after and not both.
 */
const keysWithRecordMergedIntoChanged = (change: PlanChange): readonly RecordKey.Type[] =>
  pipe(
    entryChangesToCompareOf(change),
    Arr.filter(
      ({ entryBefore, entryAfter }) =>
        RecordReviewed.isEdited(entryAfter) &&
        !Equal.equals(
          newRecordMergedIntoOf(change.before, entryBefore),
          newRecordMergedIntoOf(change.after, entryAfter)
        )
    ),
    Arr.map(({ entryAfter }) => RecordKeyed.keyOf(entryAfter))
  )

/**
 * What `entry`'s record is merged into in force ({@link entryMergedIntoOf})
 * and what the reviewer made of the merge: its choice, the fields it takes
 * included though they count for nothing while the other is edited
 * (`Contribution.mergeAsCounted`), and the record's own edit.
 */
const mergeIntoIncomingAsReviewed = (plan: Type, entry: PlanEntry.Type): Option.Option<object> =>
  Option.map(entryMergedIntoOf(plan, entry), () =>
    Data.struct({
      choice: RecordReviewed.effectiveChoiceOf(entry),
      edit: RecordReviewed.editIfAny(entry),
    })
  )

/**
 * The keys of the records edited after `change` whose edit no longer starts
 * where it was made since a record merged into them changed: it merges in or
 * no longer does, it takes other fields, or its own edit changed
 * ({@link mergeIntoIncomingAsReviewed}).
 *
 * @remarks
 * An edit of a new record starts from it with the records merged into it
 * applied (`resourceEditStartsFrom`).
 */
const keysWithRecordMergedInChanged = (change: PlanChange): readonly RecordKey.Type[] =>
  Arr.flatMap(entryChangesToCompareOf(change), ({ entryBefore, entryAfter }) => {
    const { before, after } = change
    const mergesTheSame = Equal.equals(
      mergeIntoIncomingAsReviewed(before, entryBefore),
      mergeIntoIncomingAsReviewed(after, entryAfter)
    )
    if (mergesTheSame) return []
    return [entryMergedIntoOf(before, entryBefore), entryMergedIntoOf(after, entryAfter)].flatMap(
      (mergedInto) => Option.toArray(mergedInto).map(RecordKeyed.keyOf)
    )
  })

/** `plan` with the edit of each record under one of `keys` removed. */
const withEditsRemoved = (plan: Type, keys: Iterable<RecordKey.Type>): Type =>
  modifyEntries({ plan, keys, modify: (entry) => PlanEntry.withEdit(entry, Option.none()) })

/** The plan after `change`, a change of choices, with the edit of every other record whose start it moves removed. */
const withMovedEditsRemoved = (change: PlanChange): Type =>
  withEditsRemoved(change.after, [
    ...keysWithRecordAheadChanged(change),
    ...keysWithRecordMergedIntoChanged(change),
    ...keysWithRecordMergedInChanged(change),
  ])

/**
 * `after`, what a choice makes of `before`, an entry of `plan`, with its edit
 * put back when nothing was decided for its record and the choice does not
 * merge it.
 *
 * @remarks
 * `PlanEntry.withChoice` measures the edit against the merge chosen. One
 * into a record no longer saved as new is not in force, and the edit made
 * meanwhile starts from the record itself, where saving it as new or not
 * adding it leaves it.
 */
const withEditKeptIfUndecided = (
  plan: Type,
  before: PlanEntry.Type,
  after: PlanEntry.Type
): PlanEntry.Type =>
  RecordReviewed.isEdited(before) &&
  isUndecided(plan, before) &&
  Option.isNone(RecordReviewed.effectiveChoiceIfMerge(after))
    ? PlanEntry.withEdit(after, RecordReviewed.editIfAny(before))
    : after

/**
 * `plan` with the reviewer's `choice` for every record under one of `keys`,
 * each edit removed whose start that moves: the record's own
 * (`PlanEntry.withChoice`, {@link withEditKeptIfUndecided}), each later record's into the same record
 * ({@link keysWithRecordAheadChanged}), each of a record merged into it
 * ({@link keysWithRecordMergedIntoChanged}), and that of the incoming record
 * it merges into ({@link keysWithRecordMergedInChanged}).
 */
const choose = (plan: Type, keys: Iterable<RecordKey.Type>, choice: RecordChoice.Type): Type =>
  withMovedEditsRemoved({
    before: plan,
    after: modifyEntries({
      plan,
      keys,
      modify: (entry) => withEditKeptIfUndecided(plan, entry, PlanEntry.withChoice(entry, choice)),
    }),
  })

/**
 * `plan` with the reviewer's choice cleared for every record under one of
 * `keys`, back to its suggestion, each edit removed whose start that moves:
 * the record's own (`PlanEntry.withChoiceCleared`), and the others'
 * {@link choose} removes.
 */
const reset = (plan: Type, keys: Iterable<RecordKey.Type>): Type =>
  withMovedEditsRemoved({
    before: plan,
    after: modifyEntries({
      plan,
      keys,
      modify: (entry) => withEditKeptIfUndecided(plan, entry, PlanEntry.withChoiceCleared(entry)),
    }),
  })

/**
 * `plan` with the entry of the record under `key` edited to `edit`, or its
 * edit cleared by `None`. The records merged into it stay merged, and the
 * edit of each is removed: it started from this record as it was
 * ({@link keysWithRecordMergedIntoChanged}). So is the edit of the incoming
 * record it merges into, which started from what this one brought
 * ({@link keysWithRecordMergedInChanged}). So of a new record and those
 * merged into it, either it is edited or they are.
 */
const setEdit = (plan: Type, key: RecordKey.Type, edit: Option.Option<FhirResource>): Type => {
  const edited = modifyEntries({
    plan,
    keys: [key],
    modify: (entry) => PlanEntry.withEdit(entry, edit),
  })
  const change = { before: plan, after: edited }
  return withEditsRemoved(edited, [
    ...keysWithRecordMergedIntoChanged(change),
    ...keysWithRecordMergedInChanged(change),
  ])
}

/**
 * The keys of the records edited in `before` whose edit `after`, the plan
 * after a change, no longer holds: the edits the change removes. A choice
 * removes an edit when it moves where the edit starts (`choose`).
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
  choiceInForceOf,
  choose,
  contributionIfMergeOf,
  entryMergedIntoIfNotSavedAsNew,
  entryMergedIntoOf,
  get,
  has,
  idIfAdded,
  isUndecided,
  keysWithEditRemoved,
  make,
  recordMergedIntoOf,
  reset,
  setEdit,
  withEntries,
}
export type { Type }
