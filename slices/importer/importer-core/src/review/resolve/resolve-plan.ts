/**
 * Resolve a plan: which id each record of an import plan is written under,
 * what each choice writes, and when an implied record is written.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, type DateTime, HashMap, HashSet, Match, Option } from 'effect'

import {
  type ImportPlan,
  IncomingRecord,
  FileSetMember,
  RecordKeyed,
  PlanEntry,
  type RecordKey,
  IncomingResource,
} from '../../domain/index.ts'
import { MergeSequencesByExistingRecord } from '../../merging/index.ts'
import * as ExistingWrites from './existing-writes.ts'
import { landReferences } from './land-references.ts'
import * as PlanResolution from './plan-resolution.ts'
import * as ResolutionMemo from './resolution-memo.ts'

/** The id of each record of `plan` whose choice adds it (`PlanEntry.idIfAdded`), by its key. */
const idsOf = (plan: ImportPlan.Type): HashMap.HashMap<RecordKey.Type, string> =>
  HashMap.fromIterable(
    Arr.filterMap(plan.entries, (entry) =>
      Option.map(PlanEntry.idIfAdded(entry), (id) => [RecordKeyed.keyOf(entry), id] as const)
    )
  )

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

/** The literal references held by what `records` write when saved as new, and by `existingWrites`. */
const literalReferencesWritten = (
  records: readonly PlanResolution.LandedRecord[],
  existingWrites: ExistingWrites.Type
): HashSet.HashSet<string> =>
  HashSet.fromIterable(
    [
      ...records.filter(PlanResolution.isSavedAsNew),
      ...ExistingWrites.toValues(existingWrites),
    ].flatMap(({ references }) =>
      Arr.filterMap(references, ({ reference: heldReference }) =>
        Option.fromNullable(heldReference.reference)
      )
    )
  )

/**
 * Whether `record` is left out: an implied record
 * (`FileSetMember.isImplied`) whose choice adds it under an id, that no
 * decoded record's write names by literal reference among `namedByDecodedWrites`. Nothing
 * is written for it and its merge is not made. A decoded record is never
 * left out.
 */
const isLeftOut = (
  namedByDecodedWrites: HashSet.HashSet<string>,
  landed: PlanResolution.LandedRecord
): boolean =>
  FileSetMember.isImplied(landed) &&
  Option.exists(
    PlanEntry.idIfAdded(landed.entry),
    (recordId) =>
      !HashSet.has(namedByDecodedWrites, IncomingResource.literalReferenceUnder(landed, recordId))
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
 * What is written for `record`, by what its choice makes of its resolved
 * resource (`PlanResolution.LandedChoice`): saved as new, that resource
 * under its id; merged into existing, what `existingWrites` holds for the
 * server record it merges into, the one write every record merging into it
 * shares; not added, nothing.
 */
const writtenResourceOf = (
  existingWrites: ExistingWrites.Type,
  record: PlanResolution.LandedRecord
): Option.Option<FhirResourceWithId> =>
  Match.value(record.landedChoice).pipe(
    Match.tagsExhaustive({
      SavedAsNew: ({ newRecord }) => Option.some(newRecord),
      MergedIntoExisting: ({ contribution }) =>
        ExistingWrites.writtenResourceFor(existingWrites, contribution.existing),
      NotAdded: () => Option.none(),
    })
  )

/**
 * `plan` resolved through `memo`, at the instant `memo` was made at.
 *
 * @param memo - The resolution memo of the plan `plan` is with other
 *   choices (`ResolutionMemo.of`)
 * @param plan - The plan, the reviewer's choices made
 * @returns The resolution, a pure function of the memo's instant and
 *   `plan`: the same as resolving `plan` through a new memo. A record
 *   saved as new is written under the id the plan holds for it
 *   (`PlanEntry.idIfSavedAsNew`). So resolving one plan at one instant
 *   always gives the same resolution.
 *
 * @remarks
 * In order:
 * 1. Every record whose choice adds it gets its id ({@link idsOf}), even
 *    one later left out ({@link isLeftOut}).
 * 2. The plan's choices say where a reference to each record lands
 *    (`landReferences`).
 * 3. Each record as reviewed, its edit or its resource, has its references
 *    resolved by that table (`ResolutionMemo.landedRecordOf`).
 * 4. The decoded records' writes are made alone: what is written for each
 *    server record they merge into ({@link existingWritesOf}). An
 *    implied record is left out unless one of those writes names it
 *    ({@link isLeftOut}). No merge a decoded record makes waits on an
 *    implied record (`IncomingRecord.mergeOrder`), so these writes can be
 *    read before any implied record is counted in.
 * 5. The writes are made again, of every record not left out
 *    ({@link existingWritesOf}). The write of a server record no
 *    implied record among them merges into is the one step 4 made, read from
 *    the memo.
 * 6. Each record is resolved, in plan order ({@link writtenResourceOf},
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
 * (`ResolutionMemo.heldTargetOf`).
 */
const resolvePlanThrough = (
  memo: ResolutionMemo.Type,
  plan: ImportPlan.Type
): PlanResolution.Type => {
  const memoForPlan = ResolutionMemo.forPlan(memo, landReferences(memo, plan, idsOf(plan)))
  const landedRecords = plan.entries.map((entry) =>
    ResolutionMemo.landedRecordOf(memoForPlan, entry)
  )
  const decoded = landedRecords.filter((landed) => !FileSetMember.isImplied(landed))
  const decodedWrites = existingWritesOf(memoForPlan, decoded)
  const namedByDecodedWrites = literalReferencesWritten(decoded, decodedWrites)

  const notLeftOut = landedRecords.filter((record) => !isLeftOut(namedByDecodedWrites, record))
  const existingWrites = existingWritesOf(memoForPlan, notLeftOut)
  return landedRecords.map((record) =>
    isLeftOut(namedByDecodedWrites, record)
      ? leftOutRecordOf(memoForPlan, record)
      : ResolutionMemo.resolvedRecordOf(
          memoForPlan,
          record,
          writtenResourceOf(existingWrites, record)
        )
  )
}

/**
 * `plan` resolved at `now`, through a memo of its own
 * ({@link resolvePlanThrough}): for a caller that resolves a plan once.
 */
const resolvePlan = (now: DateTime.DateTime, plan: ImportPlan.Type): PlanResolution.Type =>
  resolvePlanThrough(ResolutionMemo.of(now, plan), plan)

export { resolvePlan, resolvePlanThrough }
