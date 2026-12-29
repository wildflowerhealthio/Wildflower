/**
 * Resolve a plan: which id each record of an import plan is written under,
 * what each choice writes, and when an implied record is written.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, type DateTime, HashSet, Match, Option } from 'effect'

import {
  type ImportPlan,
  IncomingRecord,
  FileSetMember,
  OnePerRecord,
  PlanEntry,
  IncomingResource,
} from '../../domain/index.ts'
import { MergeSequencesByExistingRecord } from '../../merging/index.ts'
import * as ExistingWrites from './existing-writes.ts'
import { landReferences } from './land-references.ts'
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
 * The literal reference `landed`'s record is written under when its choice
 * adds it under an id; `None` when its choice does not add it.
 */
const literalReferenceIfAdded = (landed: PlanResolution.LandedRecord): Option.Option<string> =>
  Option.map(PlanEntry.idIfAdded(landed.entry), (recordId) =>
    IncomingResource.literalReferenceUnder(landed, recordId)
  )

/**
 * The records of a plan kept so far, the ones that are not left out,
 * beside what they write for the server records they merge into
 * ({@link existingWritesOf} of `records`).
 */
interface KeptRecords {
  readonly records: readonly PlanResolution.LandedRecord[]
  readonly existingWrites: ExistingWrites.Type
}

/** `records` kept, with the writes they make. */
const keptRecordsOf = (
  memoForPlan: ResolutionMemo.ForPlan,
  records: readonly PlanResolution.LandedRecord[]
): KeptRecords => ({ records, existingWrites: existingWritesOf(memoForPlan, records) })

/**
 * `kept` with `newlyKept` kept too. The writes are made again only when one
 * of `newlyKept` merges into a server record: with no new contribution,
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
    : { records, existingWrites: kept.existingWrites }
}

/**
 * Of `literalReferences`, those `kept` write: held by what its records
 * write when saved as new, and by its writes for server records.
 */
const literalReferencesWrittenAmong = (
  literalReferences: HashSet.HashSet<string>,
  { records, existingWrites }: KeptRecords
): HashSet.HashSet<string> =>
  HashSet.fromIterable(
    [
      ...records.filter(PlanResolution.isSavedAsNew),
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
 * Whether `landed`, among the records not yet kept, is left out: an implied
 * record (`FileSetMember.isImplied`) whose choice adds it under an id
 * ({@link literalReferenceIfAdded}), that no kept record's write names by
 * literal reference among `namedByKeptWrites`. Nothing is written for it
 * and its merge is not made. A decoded record is never left out.
 */
const isLeftOut = (
  namedByKeptWrites: HashSet.HashSet<string>,
  landed: PlanResolution.LandedRecord
): boolean =>
  FileSetMember.isImplied(landed) &&
  Option.exists(
    literalReferenceIfAdded(landed),
    (literalReference) => !HashSet.has(namedByKeptWrites, literalReference)
  )

/**
 * `kept` with each of `undecided` that a kept record's write names kept
 * too, and each those name in turn: a newly kept record's own write is
 * read next, until no kept record's write names a record not yet kept. So
 * every implied record a kept record's write names is kept: by what a
 * record saves as new, its edit included, or by a server record it is
 * linked into. The rest of `undecided` are left out ({@link isLeftOut}).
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
  const namedByKeptWrites = literalReferencesWrittenAmong(
    HashSet.fromIterable(Arr.filterMap(undecided, literalReferenceIfAdded)),
    kept
  )
  const [newlyKept, stillUndecided] = Arr.partition(undecided, (record) =>
    isLeftOut(namedByKeptWrites, record)
  )
  return Arr.isNonEmptyReadonlyArray(newlyKept)
    ? withNamedKept(memoForPlan, withAlsoKept(memoForPlan, kept, newlyKept), stillUndecided)
    : kept
}

/**
 * Whether `record`'s choice, made alone, writes something: it is saved as
 * new, or it merges into a server record and has a field, an edit, an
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
      NotAdded: () => false,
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
 * What is written for the server record `record` merges into: what
 * `existingWrites` holds for it, the one write every record merging into it
 * shares. `None` when its choice is no merge, or nothing is written for
 * that server record.
 */
const writtenForExistingOf = (
  existingWrites: ExistingWrites.Type,
  record: PlanResolution.LandedRecord
): Option.Option<FhirResourceWithId> =>
  Option.flatMap(PlanResolution.contributionIfMerged(record), ({ existing }) =>
    ExistingWrites.writtenResourceFor(existingWrites, existing)
  )

/**
 * SKETCH (#1470). What is written for `newRecord`, a record saved as new:
 * itself, carrying as well each qualified identifier the records merged into
 * it carry and it lacks, its own first (`IdentifierUnion.union`, as Group
 * adds those of a record's other files, `IncomingRecord.withIdentifiersAdded`).
 * The same object when none is merged into it, or they add none.
 *
 * @param mergedIn - The landed records merged into it
 *   (`LandedChoice.MergedIntoNew`), in merge order
 *
 * @remarks
 * This is all a merge into a new record writes, so it needs no merge
 * sequence: `Contribution`, `MergeSequence`, the contributions memo and the
 * walk in merge order stay about existing records, as they are. Held in the
 * resolution memo by the new record's landed record and those merged in, so
 * the same records give back the same object.
 *
 * A kept record that merges into a new record keeps that record: its
 * literal is among those needed ({@link literalReferencesWrittenAmong}).
 * Nothing the merged record's own resource references is written by it.
 */
declare const writtenForNewRecord: (
  newRecord: FhirResourceWithId,
  mergedIn: readonly PlanResolution.LandedRecord[]
) => FhirResourceWithId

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
 *    later left out ({@link isLeftOut}).
 * 2. Each record as reviewed, its edit or its resource, has its references
 *    resolved by that table (`ResolutionMemo.landedRecordOf`).
 * 3. The decoded records are kept, and their writes made alone: what is
 *    written for each server record they merge into
 *    ({@link keptRecordsOf}). No merge a decoded record makes waits on an
 *    implied record (`IncomingRecord.mergeOrder`), so these writes can be
 *    read before any implied record is counted in.
 * 4. An implied record is kept while a kept record's write names it, the
 *    decoded records' first ({@link withNamedKept}): what it saves as
 *    new, its edit included, and the server record it merges into, linked
 *    by the table, can name another, which is then kept too. The writes
 *    are made again, of every kept record, each time a newly kept implied
 *    record merges into a server record ({@link withAlsoKept}). Each
 *    write is read from the memo, so a server record's is the object step
 *    3 made while no kept implied record merges into it. An implied record
 *    no kept record's write names is left out ({@link isLeftOut}).
 * 5. Each record is resolved, in plan order ({@link writtenForExistingOf},
 *    {@link leftOutRecordOf}).
 *
 * What is written for a record:
 * - save as new: the resolved resource under its id;
 * - merge into existing: the server record with the taken fields of every
 *   record that merges into it laid over it in merge order
 *   (`IncomingRecord.mergeOrder`), later winning, an edit replacing its
 *   content whole, every identifier they carry added, and each
 *   of its unlinked references linked where the table lands it on a literal;
 *   nothing when none of them takes a field, edits it or adds an identifier
 *   and no reference gains its link (`ExistingWrites.writeOfOneExisting`);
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
  const referenceTable = landReferences(memo, plan.externalReferenceTargetMatches, entries)
  const memoForPlan = ResolutionMemo.forPlan(memo, referenceTable)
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
      ? ResolutionMemo.resolvedRecordOf(
          memoForPlan,
          record,
          writtenForExistingOf(kept.existingWrites, record)
        )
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
