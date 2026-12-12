/**
 * Resolve a plan: which id each record of an import plan is written under,
 * what each choice writes, and when a placeholder is written.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, type DateTime, HashMap, HashSet, Match, Option } from 'effect'

import { type ImportPlan, PlanEntry, IncomingRecord, type RecordKey } from '../../domain/index.ts'
import { MergeSequencesByExistingRecord } from '../../merging/index.ts'
import * as ExistingWrites from './existing-writes.ts'
import { landReferences } from './land-references.ts'
import * as PlanResolution from './plan-resolution.ts'
import * as ResolutionMemo from './resolution-memo.ts'

/**
 * The id `entry`'s record is written under or links to, by its effective
 * choice: the server record's for merge into existing, its id if saved as
 * new for save as new (`PlanEntry.idIfSavedAsNew`). `None` for don't add,
 * and for no choice.
 *
 * @remarks
 * Read off the entry, since the reference table needs every record's id
 * before any record lands ({@link idsOf}). Once a record has landed, the
 * same id is read off what its choice made (`PlanResolution.idIfAdded`).
 */
const idOf = (entry: PlanEntry.Type): Option.Option<string> =>
  Option.flatMap(PlanEntry.effectiveChoice(entry), (choice) =>
    Match.value(choice).pipe(
      Match.tagsExhaustive({
        MergeIntoExistingRecord: ({ existing }) => Option.some(existing.id),
        SaveAsNewRecord: () => Option.some(entry.idIfSavedAsNew),
        DontAdd: () => Option.none(),
      })
    )
  )

/** The id of each record of `plan` that is written or linked ({@link idOf}), by its key. */
const idsOf = (plan: ImportPlan.Type): HashMap.HashMap<RecordKey.Type, string> =>
  HashMap.fromIterable(
    Arr.filterMap(plan.entries, (entry) =>
      Option.map(idOf(entry), (id) => [entry.record.key, id] as const)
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
  const recordsInMergeOrder = IncomingRecord.inMergeOrder(records, ({ entry }) => entry.record)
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
 * Whether `record` is left out: a placeholder
 * (`IncomingRecord.isPlaceholder`), written or linked under an id, that no
 * decoded record's write names by literal reference among `namedByDecodedWrites`. Nothing
 * is written for it and its merge is not made. A decoded record is never
 * left out.
 */
const isLeftOut = (
  namedByDecodedWrites: HashSet.HashSet<string>,
  landed: PlanResolution.LandedRecord
): boolean =>
  IncomingRecord.isPlaceholder(landed.entry.record) &&
  Option.exists(
    PlanResolution.idIfAdded(landed),
    (recordId) =>
      !HashSet.has(
        namedByDecodedWrites,
        IncomingRecord.literalReferenceUnder(landed.entry.record, recordId)
      )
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
 * 1. Every record that is written or linked gets its id ({@link idsOf}).
 * 2. The plan's choices say where a reference to each record lands
 *    (`landReferences`).
 * 3. Each record as reviewed, its edit or its resource, has its references
 *    resolved by that table (`ResolutionMemo.landedRecordOf`).
 * 4. The decoded records' writes are made alone: what is written for each
 *    server record they merge into ({@link existingWritesOf}). A
 *    placeholder is left out unless one of those writes names it
 *    ({@link isLeftOut}). No merge a decoded record makes waits on a
 *    placeholder (`IncomingRecord.mergeOrder`), so these writes can be
 *    read before any placeholder is counted in.
 * 5. The writes are made again, of every record not left out
 *    ({@link existingWritesOf}). The write of a server record no
 *    placeholder among them merges into is the one step 4 made, read from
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
 * (`ResolutionMemo.Type`). So a record whose entry, the entries of the
 * records its resource can reach, and what is written for it are the
 * objects they were at an earlier resolving through `memo` is resolved as
 * the same object, when it is left out as unneeded at both or at neither.
 */
const resolvePlanThrough = (
  memo: ResolutionMemo.Type,
  plan: ImportPlan.Type
): PlanResolution.Type => {
  const table = landReferences(memo.resolvesAt, memo.recordKeyIndex, plan, idsOf(plan))
  const memoForPlan = ResolutionMemo.forPlan(memo, plan, table)
  const landedRecords = plan.entries.map((entry) =>
    ResolutionMemo.landedRecordOf(memoForPlan, entry)
  )
  const decoded = landedRecords.filter(({ entry }) => !IncomingRecord.isPlaceholder(entry.record))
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
