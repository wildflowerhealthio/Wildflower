/**
 * Merging incoming records: which records of a type can be merged, which of
 * several prevails, and the plan once the reviewer says they are one.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, Either, Option } from 'effect'

import {
  ImportPlan,
  IncomingRecord,
  IncomingResource,
  PlanEntry,
  RecordChoice,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
} from '../domain/index.ts'

/**
 * Why incoming records are not merged, each naming the record it is about.
 *
 * - `NotTwoRecordsOfOneType`: `record` is the record that prevails itself,
 *   of another type than it, or one the plan holds no entry for; or there
 *   is no record to merge into it.
 * - `GoesToServerRecord`: `record` has an identity match on the server that
 *   may be its own (`PlanEntry.hasIdentityMatchThatMayBeItsOwn`), which is
 *   where it goes. It is in no merge, as the record that prevails or as one
 *   merged.
 * - `RecordIsMerged`: `record` is merged into an incoming record already.
 *   It is taken out of that merge first, by any other choice; the record
 *   it is merged into stands for it in a merge meanwhile.
 */
type MergeRefusal = Data.TaggedEnum<{
  NotTwoRecordsOfOneType: { readonly record: RecordKey.Type }
  GoesToServerRecord: { readonly record: RecordKey.Type }
  RecordIsMerged: { readonly record: RecordKey.Type }
}>

const MergeRefusal = Data.taggedEnum<MergeRefusal>()

/**
 * Why `entry`'s record can be in no merge of several incoming records,
 * neither as the one that prevails nor as one merged; `None` when it can.
 * It is the one statement of who can be merged: the list of candidates
 * ({@link mergeCandidatesOfType}) and the merge
 * ({@link mergeIncomingRecords}) both read it.
 */
const refusalIfInMerge = (entry: PlanEntry.Type): Option.Option<MergeRefusal> => {
  const record = RecordKeyed.keyOf(entry)
  if (RecordReviewed.isMergedIntoIncoming(entry)) {
    return Option.some(MergeRefusal.RecordIsMerged({ record }))
  }
  return PlanEntry.hasIdentityMatchThatMayBeItsOwn(entry)
    ? Option.some(MergeRefusal.GoesToServerRecord({ record }))
    : Option.none()
}

/** An incoming record offered to be merged with others of its type, and why it cannot be when it cannot. */
interface MergeCandidate {
  readonly entry: PlanEntry.Type
  readonly refusalIfMerged: Option.Option<MergeRefusal>
}

/**
 * Every record of `plan` of `resourceType` that is merged into no incoming
 * record, in merge order (`IncomingRecord.inMergeOrder`), each with why it
 * cannot be merged with the others when it cannot
 * ({@link refusalIfInMerge}). So a person is offered once, as the
 * record that prevails for them (`ImportPlan.prevailingEntryOf`), and the
 * records merged into it come along.
 */
const mergeCandidatesOfType = (
  plan: ImportPlan.Type,
  resourceType: string
): readonly MergeCandidate[] =>
  IncomingRecord.inMergeOrder(
    plan.entries.filter(
      (entry) =>
        !RecordReviewed.isMergedIntoIncoming(entry) &&
        IncomingResource.resourceTypeOf(entry) === resourceType
    )
  ).map((entry) => ({ entry, refusalIfMerged: refusalIfInMerge(entry) }))

/** Several incoming records to merge: the one that prevails, and the others, merged into it in this order. */
interface RecordsToMerge {
  readonly prevailing: RecordKey.Type
  readonly merged: readonly RecordKey.Type[]
}

/**
 * Which of the records of `plan` under `keys` prevails once they are
 * merged, and which are merged into it: the first in merge order
 * (`IncomingRecord.inMergeOrder`: decoded before implied, then plan order)
 * prevails, and the rest follow in that order. `None` for fewer than two
 * records of the plan.
 */
const recordsToMergeOf = (
  plan: ImportPlan.Type,
  keys: readonly RecordKey.Type[]
): Option.Option<RecordsToMerge> => {
  const [prevailing, ...merged] = IncomingRecord.inMergeOrder(
    plan.entries.filter((entry) => keys.some((key) => RecordKeyed.sameKey(entry, key)))
  ).map(RecordKeyed.keyOf)
  return prevailing !== undefined && Arr.isNonEmptyReadonlyArray(merged)
    ? Option.some({ prevailing, merged })
    : Option.none()
}

/** Why the record under `merged` is not merged into `prevailingEntry`; `Right` its entry when it is. */
const entryToMerge = (
  plan: ImportPlan.Type,
  prevailingEntry: PlanEntry.Type,
  merged: RecordKey.Type
): Either.Either<PlanEntry.Type, MergeRefusal> =>
  Either.gen(function* () {
    const mergedEntry = yield* Either.fromOption(
      Option.filter(
        ImportPlan.get(plan, merged),
        (entry) =>
          !RecordKeyed.sameKey(entry, prevailingEntry) &&
          IncomingResource.resourceTypeOf(entry) ===
            IncomingResource.resourceTypeOf(prevailingEntry)
      ),
      () => MergeRefusal.NotTwoRecordsOfOneType({ record: merged })
    )
    return yield* entryInMerge(mergedEntry)
  })

/** `entry` when its record can be in a merge, else why not ({@link refusalIfInMerge}). */
const entryInMerge = (entry: PlanEntry.Type): Either.Either<PlanEntry.Type, MergeRefusal> =>
  Option.match(refusalIfInMerge(entry), {
    onNone: () => Either.right(entry),
    onSome: Either.left,
  })

/**
 * `plan` with each record under one of `merged` merged into the one under
 * `prevailing`, and that one's edit made `editOfPrevailing`. It is one
 * choice for the merged records and one edit, each made as any other is:
 *
 * 1. The records under `merged` are merged into the one under `prevailing`
 *    (`ImportPlan.choose` with `MergeIntoIncomingRecord`). That removes
 *    their own edits, as any choice that changes what a record merges into
 *    does. The record that prevails keeps the choice it has, and the
 *    records merged into one of `merged` come along as they are.
 * 2. The prevailing record's edit is `editOfPrevailing` from then on
 *    (`ImportPlan.setEdit`): `Some` sets it, and `None` clears the one it
 *    had.
 *
 * @returns Why the records are not merged ({@link MergeRefusal}), when they
 *   are not: the first refusal met, naming its record. It is all or
 *   nothing, so one record refused leaves the plan as it is. Every record
 *   named, the prevailing one too, is one that can be in a merge
 *   ({@link refusalIfInMerge}), so what is refused is what
 *   {@link mergeCandidatesOfType} leaves out or marks.
 *
 * @remarks
 * Nothing is copied from the merged records by this. What is wanted of them
 * is in the edit (`synthesizedMergeOf` makes one to start from), and from
 * then on it is the prevailing record's edit and nothing more: it stays
 * when a merge is undone, a choice it does not stand under removes it
 * (`PlanEntry.keepsEdit`: a server record chosen for a record that had
 * none), and a read again drops it, as it drops every edit.
 */
const mergeIncomingRecords = (
  plan: ImportPlan.Type,
  {
    merged,
    prevailing,
    editOfPrevailing,
  }: RecordsToMerge & { readonly editOfPrevailing: Option.Option<FhirResource> }
): Either.Either<ImportPlan.Type, MergeRefusal> =>
  Either.gen(function* () {
    const prevailingEntry = yield* Either.flatMap(
      Either.fromOption(ImportPlan.get(plan, prevailing), () =>
        MergeRefusal.NotTwoRecordsOfOneType({ record: prevailing })
      ),
      entryInMerge
    )
    if (merged.length === 0) {
      return yield* Either.left(MergeRefusal.NotTwoRecordsOfOneType({ record: prevailing }))
    }
    yield* Either.all(merged.map((key) => entryToMerge(plan, prevailingEntry, key)))
    return ImportPlan.setEdit(
      ImportPlan.choose(
        plan,
        merged,
        RecordChoice.MergeIntoIncomingRecord({ recordMergedInto: prevailing })
      ),
      prevailing,
      editOfPrevailing
    )
  })

export { mergeCandidatesOfType, mergeIncomingRecords, MergeRefusal, recordsToMergeOf }
export type { MergeCandidate, RecordsToMerge }
