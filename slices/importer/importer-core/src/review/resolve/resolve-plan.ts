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
 * Of `literalReferences`, those held by what `records` write when saved as
 * new, and by `existingWrites`. When `literalReferences` is empty, no write
 * is read.
 */
const literalReferencesWrittenAmong = (
  literalReferences: HashSet.HashSet<string>,
  records: readonly PlanResolution.LandedRecord[],
  existingWrites: ExistingWrites.Type
): HashSet.HashSet<string> =>
  HashSet.size(literalReferences) === 0
    ? HashSet.empty()
    : HashSet.fromIterable(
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
 * Whether `record` is left out: an implied record
 * (`FileSetMember.isImplied`) whose choice adds it under an id
 * ({@link literalReferenceIfAdded}), that no decoded record's write names
 * by literal reference among `namedByDecodedWrites`. Nothing is written
 * for it and its merge is not made. A decoded record is never left out.
 */
const isLeftOut = (
  namedByDecodedWrites: HashSet.HashSet<string>,
  landed: PlanResolution.LandedRecord
): boolean =>
  FileSetMember.isImplied(landed) &&
  Option.exists(
    literalReferenceIfAdded(landed),
    (literalReference) => !HashSet.has(namedByDecodedWrites, literalReference)
  )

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
 * @remarks
 * In order:
 * 1. The plan's choices say where a reference to each record lands
 *    (`landReferences`), by each record's target (`ReferenceTarget.of`). A
 *    record whose choice adds it lands on a literal under its id, even one
 *    later left out ({@link isLeftOut}).
 * 2. Each record as reviewed, its edit or its resource, has its references
 *    resolved by that table (`ResolutionMemo.landedRecordOf`).
 * 3. The decoded records' writes are made alone: what is written for each
 *    server record they merge into ({@link existingWritesOf}). An
 *    implied record is left out unless one of those writes names it
 *    ({@link isLeftOut}). No merge a decoded record makes waits on an
 *    implied record (`IncomingRecord.mergeOrder`), so these writes can be
 *    read before any implied record is counted in.
 * 4. The writes are made again, of every record not left out
 *    ({@link existingWritesOf}), when an implied record among them merges
 *    into a server record. Else they are step 3's: implied records
 *    contribute after every decoded record, so with no implied contribution
 *    every merge sequence is the decoded records' alone. The write of a
 *    server record no implied record merges into is the one step 3 made,
 *    read from the memo.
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
const resolvedInPlanOrderThrough = (
  memo: ResolutionMemo.Type,
  plan: ImportPlan.Type
): readonly PlanResolution.ResolvedRecord[] => {
  const referenceTable = landReferences(memo, plan)
  const memoForPlan = ResolutionMemo.forPlan(memo, referenceTable)
  const landedRecords = plan.entries.map((entry) =>
    ResolutionMemo.landedRecordOf(memoForPlan, entry)
  )
  const [decoded, implied] = Arr.partition(landedRecords, FileSetMember.isImplied)
  const decodedWrites = existingWritesOf(memoForPlan, decoded)
  const impliedLiteralReferences = HashSet.fromIterable(
    Arr.filterMap(implied, literalReferenceIfAdded)
  )
  const namedByDecodedWrites = literalReferencesWrittenAmong(
    impliedLiteralReferences,
    decoded,
    decodedWrites
  )

  const [impliedNotLeftOut, impliedLeftOut] = Arr.partition(implied, (record) =>
    isLeftOut(namedByDecodedWrites, record)
  )
  const leftOut: ReadonlySet<PlanResolution.LandedRecord> = new Set(impliedLeftOut)
  const hasImpliedContribution = impliedNotLeftOut.some((record) =>
    Option.isSome(PlanResolution.contributionIfMerged(record))
  )
  const existingWrites = hasImpliedContribution
    ? existingWritesOf(memoForPlan, [...decoded, ...impliedNotLeftOut])
    : decodedWrites
  return landedRecords.map((record) =>
    leftOut.has(record)
      ? leftOutRecordOf(memoForPlan, record)
      : ResolutionMemo.resolvedRecordOf(
          memoForPlan,
          record,
          writtenForExistingOf(existingWrites, record)
        )
  )
}

/**
 * `plan` resolved through `memo`, at the instant `memo` was made at
 * ({@link resolvedInPlanOrderThrough}): its resolution, one resolved record
 * per entry, in plan order.
 *
 * @param memo - The resolution memo of the plan `plan` is with other
 *   choices (`ResolutionMemo.of`)
 * @param plan - The plan, the reviewer's choices made
 *
 * @throws When two entries of `plan` are of one record
 *   (`OnePerRecord.fromValues`): a defect.
 */
const resolvePlanThrough = (
  memo: ResolutionMemo.Type,
  plan: ImportPlan.Type
): PlanResolution.Type => OnePerRecord.fromValues(resolvedInPlanOrderThrough(memo, plan))

/**
 * `plan` resolved through `memo` as {@link resolvePlanThrough} resolves
 * it, made from `previous` (`OnePerRecord.fromValuesReusing`): only the
 * records resolved as another object than in `previous` are put in place,
 * and `previous` itself is given back when none is.
 *
 * @param memo - The resolution memo `previous` was resolved through
 * @param previous - The resolution of the plan `plan` is with other choices
 * @param plan - The plan, the reviewer's choices made
 *
 * @throws When two entries of `plan` are of one record
 *   (`OnePerRecord.fromValues`): a defect.
 */
const resolvePlanAgainThrough = (
  memo: ResolutionMemo.Type,
  previous: PlanResolution.Type,
  plan: ImportPlan.Type
): PlanResolution.Type =>
  OnePerRecord.fromValuesReusing(previous, resolvedInPlanOrderThrough(memo, plan))

/**
 * `plan` resolved at `now`, through a memo of its own
 * ({@link resolvePlanThrough}): for a caller that resolves a plan once.
 */
const resolvePlan = (now: DateTime.DateTime, plan: ImportPlan.Type): PlanResolution.Type =>
  resolvePlanThrough(ResolutionMemo.of(now, plan), plan)

export { resolvePlan, resolvePlanAgainThrough, resolvePlanThrough }
