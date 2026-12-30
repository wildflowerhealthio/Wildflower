/**
 * Merging incoming records: which records of a type can be merged, which of
 * several constituents is terminal, and the plan once the reviewer says they
 * are one.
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
 * - `NotTwoRecordsOfOneType`: `record` is the terminal constituent itself,
 *   of another type than it, or one the plan holds no entry for; or there
 *   is no other constituent.
 * - `GoesToServerRecord`: `record` has an identity match on the server that
 *   may be its own (`PlanEntry.hasIdentityMatchThatMayBeItsOwn`), which is
 *   where it goes. It is in no merge, as the terminal constituent or as
 *   another.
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
 * neither as the terminal constituent nor as another; `None` when it can.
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
 * ({@link refusalIfInMerge}). So a person is offered once, as their
 * terminal record (`ImportPlan.terminalEntryOf`), and its other constituents
 * come along.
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

/** Several incoming records to merge: the terminal constituent, and the other constituents, merged into it in this order. */
interface RecordsToMerge {
  readonly terminal: RecordKey.Type
  readonly otherConstituents: readonly RecordKey.Type[]
}

/**
 * Which of the records of `plan` under `keys` is terminal once they are
 * merged, and which are its other constituents: the first in merge order
 * (`IncomingRecord.inMergeOrder`: decoded before implied, then plan order)
 * is terminal, and the rest follow in that order. `None` for fewer than two
 * records of the plan.
 */
const recordsToMergeOf = (
  plan: ImportPlan.Type,
  keys: readonly RecordKey.Type[]
): Option.Option<RecordsToMerge> => {
  const [terminal, ...otherConstituents] = IncomingRecord.inMergeOrder(
    plan.entries.filter((entry) => keys.some((key) => RecordKeyed.sameKey(entry, key)))
  ).map(RecordKeyed.keyOf)
  return terminal !== undefined && Arr.isNonEmptyReadonlyArray(otherConstituents)
    ? Option.some({ terminal, otherConstituents })
    : Option.none()
}

/** Why the record under `otherConstituent` is not merged into `terminalEntry`; `Right` its entry when it is. */
const entryToMerge = (
  plan: ImportPlan.Type,
  terminalEntry: PlanEntry.Type,
  otherConstituent: RecordKey.Type
): Either.Either<PlanEntry.Type, MergeRefusal> =>
  Either.gen(function* () {
    const otherConstituentEntry = yield* Either.fromOption(
      Option.filter(
        ImportPlan.get(plan, otherConstituent),
        (entry) =>
          !RecordKeyed.sameKey(entry, terminalEntry) &&
          IncomingResource.resourceTypeOf(entry) === IncomingResource.resourceTypeOf(terminalEntry)
      ),
      () => MergeRefusal.NotTwoRecordsOfOneType({ record: otherConstituent })
    )
    return yield* entryInMerge(otherConstituentEntry)
  })

/** `entry` when its record can be in a merge, else why not ({@link refusalIfInMerge}). */
const entryInMerge = (entry: PlanEntry.Type): Either.Either<PlanEntry.Type, MergeRefusal> =>
  Option.match(refusalIfInMerge(entry), {
    onNone: () => Either.right(entry),
    onSome: Either.left,
  })

/**
 * `plan` with each record under one of `otherConstituents` merged into the
 * one under `terminal`, and that one's edit made `editOfTerminal`. It is
 * one choice for the other constituents and one edit, each made as any
 * other is:
 *
 * 1. The records under `otherConstituents` are merged into the one under
 *    `terminal` (`ImportPlan.choose` with `MergeIntoIncomingRecord`). That
 *    removes their own edits, as any choice that changes what a record
 *    merges into does. The terminal record keeps the choice it has, and the
 *    other constituents of each of `otherConstituents` come along as they
 *    are.
 * 2. The terminal record's edit is `editOfTerminal` from then on
 *    (`ImportPlan.setEdit`): `Some` sets it, and `None` clears the one it
 *    had.
 *
 * @returns Why the records are not merged ({@link MergeRefusal}), when they
 *   are not: the first refusal met, naming its record. It is all or
 *   nothing, so one record refused leaves the plan as it is. Every record
 *   named, the terminal one too, is one that can be in a merge
 *   ({@link refusalIfInMerge}), so what is refused is what
 *   {@link mergeCandidatesOfType} leaves out or marks.
 *
 * @remarks
 * Nothing is copied from the other constituents by this. What is wanted of them
 * is in the edit (`synthesizedMergeOf` makes one to start from), and from
 * then on it is the terminal record's edit and nothing more: it stays
 * when a merge is undone, a choice it does not stand under removes it
 * (`PlanEntry.keepsEdit`: a server record chosen for a record that had
 * none), and a read again drops it, as it drops every edit.
 */
const mergeIncomingRecords = (
  plan: ImportPlan.Type,
  {
    terminal,
    otherConstituents,
    editOfTerminal,
  }: RecordsToMerge & { readonly editOfTerminal: Option.Option<FhirResource> }
): Either.Either<ImportPlan.Type, MergeRefusal> =>
  Either.gen(function* () {
    const terminalEntry = yield* Either.flatMap(
      Either.fromOption(ImportPlan.get(plan, terminal), () =>
        MergeRefusal.NotTwoRecordsOfOneType({ record: terminal })
      ),
      entryInMerge
    )
    if (otherConstituents.length === 0) {
      return yield* Either.left(MergeRefusal.NotTwoRecordsOfOneType({ record: terminal }))
    }
    yield* Either.all(otherConstituents.map((key) => entryToMerge(plan, terminalEntry, key)))
    return ImportPlan.setEdit(
      ImportPlan.choose(
        plan,
        otherConstituents,
        RecordChoice.MergeIntoIncomingRecord({ recordMergedInto: terminal })
      ),
      terminal,
      editOfTerminal
    )
  })

export { mergeCandidatesOfType, mergeIncomingRecords, MergeRefusal, recordsToMergeOf }
export type { MergeCandidate, RecordsToMerge }
