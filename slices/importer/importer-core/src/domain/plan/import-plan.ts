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
import { Array as Arr, Equal, HashSet, Match, Option, pipe } from 'effect'

import type * as LogicalReferenceMap from '../candidates/logical-reference-map.ts'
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

/**
 * The entry that prevails for `entry`'s record: its own, unless its
 * effective choice merges it into another incoming record
 * (`RecordChoice.MergeIntoIncomingRecord`), when it is the one that prevails
 * for that record. So a chain of merges is followed to its end, and the
 * entry given back never merges into an incoming record itself.
 *
 * @returns `None` when the chain names a record `plan` holds no entry for,
 *   or comes back on itself. Nothing is decided for such a record.
 *
 * @remarks
 * The one place that says a merged record goes wherever the other goes: its
 * content, its id and its choice are those of the record that prevails. It
 * is read from the choices each time and stored nowhere, so no choice leaves
 * a stale answer.
 */
const prevailingEntryOf = (plan: Type, entry: PlanEntry.Type): Option.Option<PlanEntry.Type> => {
  /** The entry at the end of the chain from `current`, having passed the entries of `passedKeys`. */
  const endOfChainFrom = (
    current: PlanEntry.Type,
    passedKeys: HashSet.HashSet<RecordKey.Type>
  ): Option.Option<PlanEntry.Type> =>
    Option.match(RecordReviewed.recordKeyIfMergedIntoIncoming(current), {
      onNone: () => Option.some(current),
      onSome: (recordMergedInto) =>
        HashSet.has(passedKeys, recordMergedInto)
          ? Option.none()
          : Option.flatMap(get(plan, recordMergedInto), (next) =>
              endOfChainFrom(next, HashSet.add(passedKeys, recordMergedInto))
            ),
    })
  return RecordReviewed.isMergedIntoIncoming(entry)
    ? endOfChainFrom(entry, HashSet.make(RecordKeyed.keyOf(entry)))
    : Option.some(entry)
}

/**
 * The choice that decides what becomes of `entry`'s record: the effective
 * choice of the entry that prevails for it ({@link prevailingEntryOf}),
 * which is never a merge into an incoming record. `None` while that entry
 * has no choice, and when there is none.
 */
const prevailingChoiceOf = (
  plan: Type,
  entry: PlanEntry.Type
): Option.Option<RecordChoice.OfPrevailingRecord> =>
  pipe(
    prevailingEntryOf(plan, entry),
    Option.flatMap(RecordReviewed.effectiveChoiceOf),
    Option.filter(RecordChoice.isOfPrevailingRecord)
  )

/** Whether nothing is decided for `entry`'s record ({@link prevailingChoiceOf}), which blocks the write. */
const isUndecided = (plan: Type, entry: PlanEntry.Type): boolean =>
  Option.isNone(prevailingChoiceOf(plan, entry))

/**
 * The id `entry`'s record is added under: the existing record's when the
 * record that prevails for it ({@link prevailingEntryOf}) merges into one,
 * that record's id if saved as new (`PlanEntry.idIfSavedAsNew`) when it is
 * saved as new. `None` when it is not added, and when nothing is decided.
 *
 * @remarks
 * Read off the plan's choices alone, so every record's id is known before
 * any record lands, and a landed record's choice writes or links under the
 * same id. A record left out as unneeded keeps this id, though it is
 * neither written nor linked.
 */
const idIfAdded = (plan: Type, entry: PlanEntry.Type): Option.Option<string> =>
  Option.flatMap(prevailingEntryOf(plan, entry), (prevailing) =>
    pipe(
      RecordReviewed.effectiveChoiceOf(prevailing),
      Option.filter(RecordChoice.isOfPrevailingRecord),
      Option.flatMap(
        Match.valueTags({
          MergeIntoExistingRecord: ({ existing }) => Option.some(existing.id),
          SaveAsNewRecord: () => Option.some(PlanEntry.idIfSavedAsNew(prevailing)),
          DontAdd: () => Option.none(),
        })
      )
    )
  )

/**
 * The keys of the records a decision is waited on, each once, in plan
 * order: for each undecided record ({@link isUndecided}), the record that
 * prevails for it, where the decision is made, or the record itself when
 * none prevails.
 *
 * @remarks
 * So a record with others merged into it is one decision, however many
 * records it leaves undecided.
 */
const keysToDecide = (plan: Type): readonly RecordKey.Type[] =>
  pipe(
    plan.entries.filter((entry) => isUndecided(plan, entry)),
    Arr.map((entry) =>
      RecordKeyed.keyOf(Option.getOrElse(prevailingEntryOf(plan, entry), () => entry))
    ),
    Arr.dedupe
  )

/** The existing record `entry`'s effective choice merges it into; `None` for any other choice and for no choice. */
const existingResourceIfMergeChosen = (entry: PlanEntry.Type): Option.Option<FhirResourceWithId> =>
  Option.flatMap(
    RecordReviewed.effectiveChoiceOf(entry),
    RecordChoice.existingRecordIfMergeIntoExisting
  )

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
 *
 * A record merged into an incoming record contributes nothing here, though
 * it goes into the existing record the record that prevails for it merges
 * into: it brings its identifiers alone, which an edit cannot change and
 * which are added whatever the edit says. So it moves the start of no edit.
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
  idIfAdded,
  isUndecided,
  keysToDecide,
  keysWithEditRemoved,
  make,
  prevailingChoiceOf,
  prevailingEntryOf,
  reset,
  setEdit,
  withEntries,
}
export type { Type }
