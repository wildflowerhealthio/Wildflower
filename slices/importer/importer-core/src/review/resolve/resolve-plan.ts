/**
 * Resolve a plan: which id each record of an import plan is written under,
 * what each choice writes, and when an implied record is written.
 *
 * @packageDocumentation
 */
import {
  type FhirResourceWithId,
  literalReferenceOf,
  type ResourceReferences,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, type DateTime, HashSet, Match, Option } from 'effect'

import { type ImportPlan, IncomingRecord, FileSetMember, OnePerRecord } from '../../domain/index.ts'
import { MergeSequencesByRecordMergedInto } from '../../merging/index.ts'
import { landReferences } from './land-references.ts'
import * as MergeWrites from './merge-writes.ts'
import * as PlanResolution from './plan-resolution.ts'
import * as ResolutionMemo from './resolution-memo.ts'

/**
 * What is written for each record `records` merge into, with the
 * contribution of each of them that merges into it applied
 * (`ResolutionMemo.writeOfMergeSequence`). One nothing is
 * written for is absent.
 *
 * @param records - The records, in any order: they contribute in merge
 *   order (`IncomingRecord.inMergeOrder`). Each brings its resolved
 *   resource (`PlanResolution.contributionIfMerged`).
 */
const mergeWritesOf = (
  memoForPlan: ResolutionMemo.ForPlan,
  records: readonly PlanResolution.LandedRecord[]
): MergeWrites.Type => {
  const recordsInMergeOrder = IncomingRecord.inMergeOrder(records)
  const contributions = Arr.filterMap(recordsInMergeOrder, PlanResolution.contributionIfMerged)
  const mergeSequencesByRecordMergedInto =
    MergeSequencesByRecordMergedInto.fromContributions(contributions)
  return MergeWrites.fromMergeSequences(mergeSequencesByRecordMergedInto, (mergeSequence) =>
    ResolutionMemo.writeOfMergeSequence(memoForPlan, mergeSequence)
  )
}

/**
 * The records of a plan kept so far, the ones that are not left out,
 * beside what they write for the records they merge into
 * ({@link mergeWritesOf} of `records`).
 */
interface KeptRecords {
  readonly records: readonly PlanResolution.LandedRecord[]
  readonly mergeWrites: MergeWrites.Type
  /** The new records they merge into, each the object its own record landed as. */
  readonly newRecordsMergedInto: ReadonlySet<FhirResourceWithId>
}

/** `records` kept, with the writes they make. */
const keptRecordsOf = (
  memoForPlan: ResolutionMemo.ForPlan,
  records: readonly PlanResolution.LandedRecord[]
): KeptRecords => ({
  records,
  mergeWrites: mergeWritesOf(memoForPlan, records),
  newRecordsMergedInto: new Set(Arr.filterMap(records, PlanResolution.newRecordIfMergedInto)),
})

/**
 * `kept` with `newlyKept` kept too. The writes are made again only when one
 * of `newlyKept` merges into another: with no new contribution,
 * every merge sequence is as it was.
 */
const withAlsoKept = (
  memoForPlan: ResolutionMemo.ForPlan,
  kept: KeptRecords,
  newlyKept: readonly PlanResolution.LandedRecord[]
): KeptRecords => {
  const records = [...kept.records, ...newlyKept]
  return newlyKept.some((record) => Option.isSome(PlanResolution.contributionIfMerged(record)))
    ? keptRecordsOf(memoForPlan, records)
    : { ...kept, records }
}

/**
 * What the merges `kept` hold write for `newRecord`, the new record of one
 * of its records, when others merge into it and change it; `None` otherwise.
 *
 * @remarks
 * Whether any does is asked first, by the object itself: an import of
 * thousands of new records asks for each on every choice, and a merge
 * contributes to the very object its record landed as.
 */
const writtenForNewRecord = (
  { newRecordsMergedInto, mergeWrites }: KeptRecords,
  newRecord: FhirResourceWithId
): Option.Option<FhirResourceWithId> =>
  newRecordsMergedInto.has(newRecord)
    ? MergeWrites.writtenResourceFor(mergeWrites, newRecord)
    : Option.none()

/**
 * Every reference `kept` writes: those of each record merged into, as the
 * merges write it, and those of each record saved as new that they do not.
 */
const referencesWrittenBy = (kept: KeptRecords): readonly ResourceReferences.ReferenceAt[] =>
  [
    ...kept.records.filter((record) =>
      Option.exists(PlanResolution.newRecordIfSavedAsNew(record), (newRecord) =>
        Option.isNone(writtenForNewRecord(kept, newRecord))
      )
    ),
    ...MergeWrites.toValues(kept.mergeWrites),
  ].flatMap(({ references }): readonly ResourceReferences.ReferenceAt[] => references)

/**
 * Of `literalReferences`, those `kept` need written: each a reference it
 * writes names ({@link referencesWrittenBy}), and that of each new record one
 * of its records merges into.
 */
const literalReferencesNeededAmong = (
  literalReferences: HashSet.HashSet<string>,
  kept: KeptRecords
): HashSet.HashSet<string> =>
  HashSet.fromIterable(
    [
      ...Arr.filterMap(referencesWrittenBy(kept), ({ reference: heldReference }) =>
        Option.fromNullable(heldReference.reference)
      ),
      ...Arr.fromIterable(kept.newRecordsMergedInto).map(literalReferenceOf),
    ].filter((literalReference) => HashSet.has(literalReferences, literalReference))
  )

/**
 * Whether `landed`, among the records not yet kept, is left out: an implied
 * record (`FileSetMember.isImplied`) whose choice adds it under an id
 * (`PlanResolution.literalReferenceIfAdded`), that no kept record needs
 * ({@link literalReferencesNeededAmong}). Nothing is written for it
 * and its merge is not made. A decoded record is never left out.
 */
const isLeftOut = (
  neededByKept: HashSet.HashSet<string>,
  landed: PlanResolution.LandedRecord
): boolean =>
  FileSetMember.isImplied(landed) &&
  Option.exists(
    PlanResolution.literalReferenceIfAdded(landed),
    (literalReference) => !HashSet.has(neededByKept, literalReference)
  )

/**
 * `kept` with each of `undecided` that a kept record's write names kept
 * too, and each those name in turn: a newly kept record's own write is
 * read next, until no kept record's write names a record not yet kept. So
 * every implied record a kept record's write names is kept: by what a
 * record saves as new, its edit included, or by a server record it is
 * linked into. So is one a kept record merges into. The rest of `undecided` are left out ({@link isLeftOut}).
 *
 * @param kept - The records kept so far: the decoded ones first, which
 *   are never left out
 * @param undecided - The implied records not yet kept. With none, no
 *   write is read
 */
const withNamedKept = (
  memoForPlan: ResolutionMemo.ForPlan,
  kept: KeptRecords,
  undecided: readonly PlanResolution.LandedRecord[]
): KeptRecords => {
  if (!Arr.isNonEmptyReadonlyArray(undecided)) return kept
  const neededByKept = literalReferencesNeededAmong(
    HashSet.fromIterable(Arr.filterMap(undecided, PlanResolution.literalReferenceIfAdded)),
    kept
  )
  const [newlyKept, stillUndecided] = Arr.partition(undecided, (record) =>
    isLeftOut(neededByKept, record)
  )
  return Arr.isNonEmptyReadonlyArray(newlyKept)
    ? withNamedKept(memoForPlan, withAlsoKept(memoForPlan, kept, newlyKept), stillUndecided)
    : kept
}

/**
 * Whether `record`'s choice, made alone, writes something: it is saved as
 * new, or it merges into another record and has a field, an edit, an
 * identifier or a link to add to it (`ResolutionMemo.writeOfMergeSequence`
 * of the merge sequence that is its contribution alone).
 */
const writesSomethingAlone = (
  memoForPlan: ResolutionMemo.ForPlan,
  record: PlanResolution.LandedRecord
): boolean =>
  Match.value(record.landedChoice).pipe(
    Match.tagsExhaustive({
      SavedAsNew: () => true,
      MergedIntoExisting: ({ contribution }) =>
        Option.isSome(ResolutionMemo.writeOfMergeSequence(memoForPlan, Arr.of(contribution))),
      MergedIntoNew: ({ contribution }) =>
        Option.isSome(ResolutionMemo.writeOfMergeSequence(memoForPlan, Arr.of(contribution))),
      NotAdded: () => false,
      Undecided: () => false,
    })
  )

/**
 * `record` resolved when it is left out ({@link isLeftOut}), nothing written
 * for it: `Unneeded` when its choice, made alone, writes something
 * ({@link writesSomethingAlone}), else labelled by its choice. Either is
 * the one the memo holds (`ResolutionMemo.unneededRecordOf`,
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
 * What the merges `kept` hold write for the record `record` is written as: the
 * server record it merges into, the one write every record merging into it
 * shares, or its own new record when others merge into it. `None` when
 * nothing is written there by a merge, and for a record merged into another
 * incoming one, whose write is that one's.
 */
const writtenByMergesFor = (
  kept: KeptRecords,
  record: PlanResolution.LandedRecord
): Option.Option<FhirResourceWithId> =>
  Match.value(record.landedChoice).pipe(
    Match.tagsExhaustive({
      SavedAsNew: ({ newRecord }) => writtenForNewRecord(kept, newRecord),
      MergedIntoExisting: ({ contribution }) =>
        MergeWrites.writtenResourceFor(kept.mergeWrites, contribution.into),
      MergedIntoNew: () => Option.none(),
      NotAdded: () => Option.none(),
      Undecided: () => Option.none(),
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
 *    later left out ({@link isLeftOut}). One merged into another incoming
 *    record lands where that one does.
 * 2. Each record as reviewed, its edit or its resource, has its references
 *    resolved by that table (`ResolutionMemo.landedRecordOf`), a new record
 *    before those that merge into it.
 * 3. The decoded records are kept, and their writes made alone: what is
 *    written for each record they merge into
 *    ({@link keptRecordsOf}). No merge a decoded record makes waits on an
 *    implied record (`IncomingRecord.mergeOrder`), so these writes can be
 *    read before any implied record is counted in.
 * 4. An implied record is kept while a kept record merges into it or a kept
 *    record's write names it, the
 *    decoded records' first ({@link withNamedKept}): what it saves as
 *    new, its edit included, and the server record it merges into, linked
 *    by the table, can name another, which is then kept too. The writes
 *    are made again, of every kept record, each time a newly kept implied
 *    record merges into a server record ({@link withAlsoKept}). Each
 *    write is read from the memo, so a server record's is the object step
 *    3 made while no kept implied record merges into it. An implied record
 *    no kept record's write names is left out ({@link isLeftOut}).
 * 5. Each record is resolved, in plan order ({@link writtenByMergesFor},
 *    {@link leftOutRecordOf}).
 *
 * What is written for a record:
 * - save as new: the resolved resource under its id, with the fields and
 *   identifiers of every record that merges into it applied as below;
 * - merge into an incoming record: nothing of its own;
 * - merge into existing: the server record with the taken fields of every
 *   record that merges into it laid over it in merge order
 *   (`IncomingRecord.mergeOrder`), later winning, an edit replacing its
 *   content whole, every identifier they carry added, and each
 *   of its unlinked references linked where the table lands it on a literal;
 *   nothing when none of them takes a field, edits it or adds an identifier
 *   and no reference gains its link (`MergeWrites.writeOfRecordMergedInto`);
 * - don't add, and no choice: nothing.
 *
 * A record that is left out has nothing written and its merge is not made.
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
  const kept = withNamedKept(memoForPlan, keptRecordsOf(memoForPlan, decoded), implied)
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
