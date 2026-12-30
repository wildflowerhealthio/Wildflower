/**
 * Resolve a plan: which id each record of an import plan is written under,
 * what each choice writes, and when an implied record is written.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, type DateTime, HashMap, HashSet, Match, Option, pipe } from 'effect'

import {
  type ImportPlan,
  IncomingRecord,
  FileSetMember,
  OnePerRecord,
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
} from '../../domain/index.ts'
import { MergeSequencesByExistingRecord } from '../../merging/index.ts'
import * as ExistingWrites from './existing-writes.ts'
import { landReferences } from './land-references.ts'
import * as NewRecordWrites from './new-record-writes.ts'
import * as PlanResolution from './plan-resolution.ts'
import * as ResolutionMemo from './resolution-memo.ts'

/**
 * What is written for each existing record `records` merge into, with the
 * contribution of each of them that merges into it applied
 * (`ResolutionMemo.writeOfMergeSequence`). An existing record nothing is
 * written for is absent.
 *
 * @param records - The records, in any order: they contribute in merge
 *   order (`IncomingRecord.inMergeOrder`). Each brings its resolved
 *   resource (`PlanResolution.contributionIfMerged`).
 */
const existingWritesOf = (
  memoForPlan: ResolutionMemo.ForPlan,
  records: readonly PlanResolution.LandedRecord[]
): ExistingWrites.Type => {
  const recordsInMergeOrder = IncomingRecord.inMergeOrder(records)
  const contributions = Arr.filterMap(recordsInMergeOrder, PlanResolution.contributionIfMerged)
  const mergeSequencesByExistingRecord =
    MergeSequencesByExistingRecord.fromContributions(contributions)
  return ExistingWrites.fromMergeSequences(mergeSequencesByExistingRecord, (mergeSequence) =>
    ResolutionMemo.writeOfMergeSequence(memoForPlan, mergeSequence)
  )
}

/**
 * What is written for each record saved as new among `records` that gains
 * an identifier from its other constituents among `records`
 * (`ResolutionMemo.newRecordWriteOf`). One that gains none is absent.
 *
 * @param records - The records, in any order: the ones combined into a new
 *   record bring their identifiers in merge order
 *   (`IncomingRecord.inMergeOrder`)
 */
const newRecordWritesOf = (
  memoForPlan: ResolutionMemo.ForPlan,
  records: readonly PlanResolution.LandedRecord[]
): NewRecordWrites.Type => {
  const combinedIntoNew = Arr.filterMap(records, (record) =>
    Option.map(PlanResolution.combinationIntoNewOf(record), ({ newRecordKey }) => ({
      newRecordKey,
      record,
    }))
  )
  if (!Arr.isNonEmptyReadonlyArray(combinedIntoNew)) return NewRecordWrites.empty
  const combinedIntoNewInMergeOrder = Arr.sortWith(
    combinedIntoNew,
    ({ record }): FileSetMember.Type => record,
    IncomingRecord.mergeOrder
  )
  const recordsByKey = OnePerRecord.fromValues(records)
  return HashMap.fromIterable(
    Arr.filterMap(
      groupInOrder(combinedIntoNewInMergeOrder, ({ newRecordKey }) => newRecordKey),
      ({ key: newRecordKey, items }) =>
        pipe(
          OnePerRecord.get(recordsByKey, newRecordKey),
          Option.flatMap((newRecord) =>
            ResolutionMemo.newRecordWriteOf(
              memoForPlan,
              newRecord,
              items.map(({ record }) => record)
            )
          ),
          Option.map((write) => [newRecordKey, write] as const)
        )
    )
  )
}

/**
 * The records of a plan kept so far, the ones that are not left out,
 * beside what they write for the server records they merge into
 * ({@link existingWritesOf} of `records`) and for the records saved as new
 * that others are combined into ({@link newRecordWritesOf} of `records`).
 */
interface KeptRecords {
  readonly records: readonly PlanResolution.LandedRecord[]
  readonly existingWrites: ExistingWrites.Type
  readonly newRecordWrites: NewRecordWrites.Type
}

/** `records` kept, with the writes they make. */
const keptRecordsOf = (
  memoForPlan: ResolutionMemo.ForPlan,
  records: readonly PlanResolution.LandedRecord[]
): KeptRecords => ({
  records,
  existingWrites: existingWritesOf(memoForPlan, records),
  newRecordWrites: newRecordWritesOf(memoForPlan, records),
})

/**
 * `kept` with `newlyKept` kept too. The writes for server records are made
 * again only when one of `newlyKept` goes into a server record: with no new
 * contribution, every merge sequence is as it was. Those for new records
 * are read again each time, which costs nothing while no record is
 * combined into a new one.
 */
const withAlsoKept = (
  memoForPlan: ResolutionMemo.ForPlan,
  kept: KeptRecords,
  newlyKept: readonly PlanResolution.LandedRecord[]
): KeptRecords => {
  const records = [...kept.records, ...newlyKept]
  return {
    records,
    existingWrites: newlyKept.some((record) =>
      Option.isSome(PlanResolution.contributionIfMerged(record))
    )
      ? existingWritesOf(memoForPlan, records)
      : kept.existingWrites,
    newRecordWrites: newRecordWritesOf(memoForPlan, records),
  }
}

/**
 * Of `literalReferences`, those `kept` write: held by what its records
 * write when saved as new, with the identifiers of their other
 * constituents, and by its writes for server records.
 */
const literalReferencesWrittenAmong = (
  literalReferences: HashSet.HashSet<string>,
  { records, existingWrites, newRecordWrites }: KeptRecords
): HashSet.HashSet<string> =>
  HashSet.fromIterable(
    [
      ...records.filter((record) => Option.isSome(PlanResolution.newRecordIfSavedAsNew(record))),
      ...NewRecordWrites.toValues(newRecordWrites),
      ...ExistingWrites.toValues(existingWrites),
    ].flatMap(({ references }) =>
      Arr.filterMap(references, ({ reference: heldReference }) =>
        Option.filter(Option.fromNullable(heldReference.reference), (literalReference) =>
          HashSet.has(literalReferences, literalReference)
        )
      )
    )
  )

/**
 * What `kept` need of the records not yet kept: the literal references
 * their writes hold ({@link literalReferencesWrittenAmong}), and the keys of
 * the records combined with one of them ({@link keysOfRecordsCombinedWith}).
 */
interface NeededByKept {
  readonly literalReferencesWritten: HashSet.HashSet<string>
  readonly keysOfRecordsCombinedWithKept: HashSet.HashSet<RecordKey.Type>
}

/**
 * The keys of the records one combination away from one of `kept`: the
 * next constituent of each of `kept` (`RecordReviewed.nextConstituentOf`),
 * and each of `undecided` whose next constituent is one of `kept`.
 *
 * @param landedRecords - Every record of the plan, landed, among which the
 *   next constituent of each of `undecided` is found
 */
const keysOfRecordsCombinedWith = (
  landedRecords: OnePerRecord.Type<PlanResolution.LandedRecord>,
  kept: readonly PlanResolution.LandedRecord[],
  undecided: readonly PlanResolution.LandedRecord[]
): HashSet.HashSet<RecordKey.Type> => {
  const undecidedCombined = undecided.filter(RecordReviewed.isCombinedWithIncoming)
  const keptRecords = new Set(Arr.isNonEmptyReadonlyArray(undecidedCombined) ? kept : [])
  const combinedWithKept = undecidedCombined.filter((record) =>
    pipe(
      RecordReviewed.nextConstituentOf(record),
      Option.flatMap((nextConstituent) => OnePerRecord.get(landedRecords, nextConstituent)),
      Option.exists((nextConstituentLanded) => keptRecords.has(nextConstituentLanded))
    )
  )
  return HashSet.fromIterable([
    ...Arr.filterMap(kept, RecordReviewed.nextConstituentOf),
    ...combinedWithKept.map(RecordKeyed.keyOf),
  ])
}

/**
 * Whether `landed`, among the records not yet kept, is left out: an implied
 * record (`FileSetMember.isImplied`) whose choice adds it under an id
 * (`PlanResolution.literalReferenceIfAdded`), that no kept record's write
 * names by that literal reference, and that is combined with no kept record
 * ({@link keysOfRecordsCombinedWith}). Nothing is written for it and its
 * choice is not made. A decoded record is never left out.
 *
 * @remarks
 * Incoming records combined are one record, so they are kept or left out
 * together. The next constituent of a kept record is kept whatever its own
 * choice: the kept record goes wherever it goes, so what it brings there,
 * its identifiers and its edit, is written with it. A record whose next
 * constituent is a kept record is kept too: its identifiers go wherever
 * that record goes.
 */
const isLeftOut = (
  { literalReferencesWritten, keysOfRecordsCombinedWithKept }: NeededByKept,
  landed: PlanResolution.LandedRecord
): boolean =>
  FileSetMember.isImplied(landed) &&
  !HashSet.has(keysOfRecordsCombinedWithKept, RecordKeyed.keyOf(landed)) &&
  Option.exists(
    PlanResolution.literalReferenceIfAdded(landed),
    (literalReference) => !HashSet.has(literalReferencesWritten, literalReference)
  )

/**
 * `kept` with each of `undecided` that a kept record's write names, or that
 * is combined with a kept record, kept too, and each those name or are
 * combined with in turn: a newly kept record's own write and combinations
 * are read next,
 * until no kept record needs a record not yet kept. So every implied record
 * a kept record's write names is kept: by what a record saves as new, its
 * edit included, or by a server record it is linked into. So is every
 * record combined with a kept one, straight or through another, one round
 * after the record between them. The rest of `undecided` are left out
 * ({@link isLeftOut}).
 *
 * @param landedRecords - Every record of the plan, landed
 * @param kept - The records kept so far: the decoded ones first, which
 *   are never left out
 * @param undecided - The implied records not yet kept. With none, no
 *   write is read
 */
const withNamedKept = (
  memoForPlan: ResolutionMemo.ForPlan,
  landedRecords: OnePerRecord.Type<PlanResolution.LandedRecord>,
  kept: KeptRecords,
  undecided: readonly PlanResolution.LandedRecord[]
): KeptRecords => {
  if (!Arr.isNonEmptyReadonlyArray(undecided)) return kept
  const neededByKept: NeededByKept = {
    literalReferencesWritten: literalReferencesWrittenAmong(
      HashSet.fromIterable(Arr.filterMap(undecided, PlanResolution.literalReferenceIfAdded)),
      kept
    ),
    keysOfRecordsCombinedWithKept: keysOfRecordsCombinedWith(
      landedRecords,
      kept.records,
      undecided
    ),
  }
  const [newlyKept, stillUndecided] = Arr.partition(undecided, (record) =>
    isLeftOut(neededByKept, record)
  )
  return Arr.isNonEmptyReadonlyArray(newlyKept)
    ? withNamedKept(
        memoForPlan,
        landedRecords,
        withAlsoKept(memoForPlan, kept, newlyKept),
        stillUndecided
      )
    : kept
}

/**
 * Whether the choice that decides `record`, made alone, writes something:
 * it is saved as new, or combined into a record saved as new, which is then
 * written, or it goes into a server record and has a field, an edit, an
 * identifier or a link to add to it (`ResolutionMemo.writeOfMergeSequence`
 * of the merge sequence that is its contribution alone).
 *
 * @remarks
 * A record combined into a new record is left out only with that record
 * ({@link isLeftOut}), so it is unneeded exactly when that record is.
 */
const writesSomethingAlone = (
  memoForPlan: ResolutionMemo.ForPlan,
  record: PlanResolution.LandedRecord
): boolean =>
  Option.exists(
    record.landedChoice,
    Match.valueTags({
      SavedAsNew: () => true,
      CombinedIntoNew: () => true,
      MergedIntoExisting: ({ contribution }) =>
        Option.isSome(ResolutionMemo.writeOfMergeSequence(memoForPlan, Arr.of(contribution))),
      NotAdded: () => false,
    })
  )

/**
 * `record` resolved when it is left out ({@link isLeftOut}), nothing written
 * for it: `Unneeded` when the choice that decides it, made alone, writes
 * something ({@link writesSomethingAlone}), else labelled by that choice.
 * Either is the one the memo holds (`ResolutionMemo.unneededRecordOf`,
 * `resolvedRecordOf`).
 */
const leftOutRecordOf = (
  memoForPlan: ResolutionMemo.ForPlan,
  record: PlanResolution.LandedRecord
): PlanResolution.ResolvedRecord =>
  writesSomethingAlone(memoForPlan, record)
    ? ResolutionMemo.unneededRecordOf(memoForPlan, record)
    : ResolutionMemo.resolvedRecordOf(memoForPlan, record, Option.none())

/**
 * What `kept` write for the record `record` is written as: the server
 * record it goes into, the one write every record going into it shares, or
 * its own new record when records combined into it add an identifier. `None`
 * when nothing is written there by a merge or a combination, and for a
 * record combined into a new record, whose write is that record's.
 */
const writtenByMergesFor = (
  { existingWrites, newRecordWrites }: KeptRecords,
  record: PlanResolution.LandedRecord
): Option.Option<FhirResourceWithId> =>
  Option.flatMap(
    record.landedChoice,
    Match.valueTags({
      SavedAsNew: () =>
        NewRecordWrites.writtenResourceFor(newRecordWrites, RecordKeyed.keyOf(record)),
      MergedIntoExisting: ({ contribution }) =>
        ExistingWrites.writtenResourceFor(existingWrites, contribution.existing),
      CombinedIntoNew: () => Option.none(),
      NotAdded: () => Option.none(),
    })
  )

/**
 * `plan` resolved through `memo`, at the instant `memo` was made at.
 *
 * @param memo - The resolution memo of the plan `plan` is with other
 *   choices (`ResolutionMemo.of`)
 * @param plan - The plan, the reviewer's choices made
 * @returns Each record of `plan` resolved, one per entry, in plan order: a
 *   pure function of the memo's instant and `plan`, the same as resolving
 *   `plan` through a new memo. A record
 *   saved as new is written under the id the plan holds for it
 *   (`PlanEntry.idIfSavedAsNew`). So resolving one plan at one instant
 *   always gives the same resolution.
 *
 * @throws When two entries of `plan` are of one record
 *   (`OnePerRecord.fromValues`): a defect.
 *
 * @remarks
 * The plan's entries are held one per record (`OnePerRecord.fromValues`),
 * and the targets, the landed records and the resolution are each a map
 * of them (`OnePerRecord.map`).
 *
 * In order:
 * 1. The plan's choices say where a reference to each record lands
 *    (`landReferences`), by each record's target (`ReferenceTarget.of`). A
 *    record whose choice adds it lands on a literal under its id, even one
 *    later left out ({@link isLeftOut}). One combined with another incoming
 *    record lands where its terminal record does
 *    (`ImportPlan.terminalEntryOf`).
 * 2. Each record as reviewed, its edit or its resource, has its references
 *    resolved by that table (`ResolutionMemo.landedRecordOf`).
 * 3. The decoded records are kept, and their writes made alone: what is
 *    written for each server record they merge into, and for each record
 *    saved as new that others are combined into
 *    ({@link keptRecordsOf}). No merge a decoded record makes waits on an
 *    implied record (`IncomingRecord.mergeOrder`), so these writes can be
 *    read before any implied record is counted in.
 * 4. An implied record is kept while it is combined with a kept record,
 *    as the next constituent of one or with one as its own, or a kept
 *    record's write names it, the decoded records' first
 *    ({@link withNamedKept}): what it saves as
 *    new, its edit included, and the server record it merges into, linked
 *    by the table, can name another, which is then kept too. The writes
 *    are made again, of every kept record, each time a newly kept implied
 *    record merges into a server record ({@link withAlsoKept}). Each
 *    write is read from the memo, so a server record's is the object step
 *    3 made while no kept implied record merges into it. An implied record
 *    no kept record's write names, combined with no kept record, is left
 *    out ({@link isLeftOut}).
 * 5. Each record is resolved, in plan order ({@link writtenByMergesFor},
 *    {@link leftOutRecordOf}).
 *
 * What is written for a record:
 * - save as new: the resolved resource under its id, carrying as well each
 *   identifier the records combined into it carry and it lacks
 *   (`NewRecordWrites.withIdentifiersOf`);
 * - combination with an incoming record: nothing of its own. It goes
 *   wherever its terminal record goes: into its new record, into the server record
 *   that one merges into, as a merge taking no field, or nowhere;
 * - merge into existing: the server record with the taken fields of every
 *   record that merges into it laid over it in merge order
 *   (`IncomingRecord.mergeOrder`), later winning, an edit replacing its
 *   content whole, every identifier they carry added, and each
 *   of its unlinked references linked where the table lands it on a literal;
 *   nothing when none of them takes a field, edits it or adds an identifier
 *   and no reference gains its link (`ExistingWrites.writeOfOneExisting`);
 * - don't add, and no choice: nothing.
 *
 * A record that is left out has nothing written and its choice is not made.
 * It is unneeded (`PlanResolution.makeUnneededRecord`) when its choice
 * would have written something, else labelled by its choice.
 *
 * What the memo gives back: a record's landed record, the write of an
 * existing record, a resolved record and an unneeded record are each read
 * through the memo for this plan (`ResolutionMemo.ForPlan`), and each is
 * the object the memo holds under what it is found from
 * (`ResolutionMemo.Type`). So a record whose entry, the targets of the
 * records its resource can reach, and what is written for it are the
 * objects they were at an earlier resolving through `memo` is resolved as
 * the same object, when it is left out as unneeded at both or at neither.
 * A target is the same object while it says the same thing
 * (`ResolutionMemo.canonicalTargetOf`).
 */
const resolvePlanThrough = (
  memo: ResolutionMemo.Type,
  plan: ImportPlan.Type
): PlanResolution.Type => {
  const entries = OnePerRecord.fromValues(plan.entries)
  const referenceTable = landReferences(memo, plan, entries)
  const memoForPlan = ResolutionMemo.forPlan(memo, plan, referenceTable)
  const landedRecords = OnePerRecord.map(entries, (entry) =>
    ResolutionMemo.landedRecordOf(memoForPlan, entry)
  )
  const [decoded, implied] = Arr.partition(
    OnePerRecord.inOrder(landedRecords),
    FileSetMember.isImplied
  )
  const kept = withNamedKept(
    memoForPlan,
    landedRecords,
    keptRecordsOf(memoForPlan, decoded),
    implied
  )
  const keptRecords = new Set(kept.records)
  return OnePerRecord.map(landedRecords, (record) =>
    keptRecords.has(record)
      ? ResolutionMemo.resolvedRecordOf(memoForPlan, record, writtenByMergesFor(kept, record))
      : leftOutRecordOf(memoForPlan, record)
  )
}

/**
 * `plan` resolved at `now`, through a memo of its own
 * ({@link resolvePlanThrough}): for a caller that resolves a plan once.
 */
const resolvePlan = (now: DateTime.DateTime, plan: ImportPlan.Type): PlanResolution.Type =>
  resolvePlanThrough(ResolutionMemo.of(now, plan), plan)

export { resolvePlan, resolvePlanThrough }
