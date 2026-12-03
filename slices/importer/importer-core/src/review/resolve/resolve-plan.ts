/**
 * Resolve a plan: which id each record of an import plan is written under,
 * what each choice writes, and when a placeholder is written.
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { WeakTupleMap } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, type DateTime, HashMap, HashSet, Match, Option } from 'effect'

import { type ImportPlan, PlanEntry, IncomingRecord, type RecordKey } from '../../domain/index.ts'
import { type Contribution, Contributions, existingOf } from '../../merging/index.ts'
import * as ExistingWrites from './existing-writes.ts'
import { landReferences } from './land-references.ts'
import * as PlanResolution from './plan-resolution.ts'
import * as ReferenceTable from './reference-table.ts'
import * as ResolutionMemo from './resolution-memo.ts'

/**
 * The id each record of `plan` that is written or linked is written under or
 * links to: the server record's for merge into existing, its id if saved as
 * new for save as new (`PlanEntry.idIfSavedAsNew`).
 */
const idsOf = (plan: ImportPlan.Type): HashMap.HashMap<RecordKey.Type, string> =>
  HashMap.fromIterable(
    Arr.filterMap(plan.entries, (entry) =>
      Option.flatMap(PlanEntry.effectiveChoice(entry), (choice) =>
        Match.value(choice).pipe(
          Match.tagsExhaustive({
            MergeIntoExistingRecord: ({ existing }) => Option.some(existing.id),
            SaveAsNewRecord: () => Option.some(entry.idIfSavedAsNew),
            DontAdd: () => Option.none(),
          }),
          Option.map((id) => [entry.record.key, id] as const)
        )
      )
    )
  )

/**
 * What resolving one plan looks things up in: the memo it reads and fills,
 * the plan's ids ({@link idsOf}) and reference table (`landReferences`),
 * and its entries by their records' keys.
 */
interface Lookups {
  readonly memo: ResolutionMemo.Type
  readonly ids: HashMap.HashMap<RecordKey.Type, string>
  readonly table: ReferenceTable.Type
  readonly entriesByKey: HashMap.HashMap<RecordKey.Type, PlanEntry.Type>
}

/** The entries of the records `resource` can reach (`ResolutionMemo.reachableRecordsOf`). */
const reachableEntriesOf = (
  { memo, entriesByKey }: Lookups,
  resource: FhirResource
): readonly PlanEntry.Type[] =>
  Arr.filterMap(ResolutionMemo.reachableRecordsOf(memo, resource), (key) =>
    HashMap.get(entriesByKey, key)
  )

/**
 * `entry`'s record landed: its id, and its resource as reviewed resolved by
 * the reference table (`PlanResolution.makeLandedRecord`). It is the one
 * the memo holds under `entry` and the entries of the records that resource
 * can reach, the same object while none of them changes.
 */
const landedRecordOf = (lookups: Lookups, entry: PlanEntry.Type): PlanResolution.LandedRecord => {
  const reviewed = PlanEntry.reviewedResourceOf(entry)
  return WeakTupleMap.getOrInsertComputed(
    lookups.memo.landedRecordsFound,
    [entry, ...reachableEntriesOf(lookups, reviewed)],
    () =>
      PlanResolution.makeLandedRecord(
        entry,
        HashMap.get(lookups.ids, entry.record.key),
        ReferenceTable.resolve(lookups.table, reviewed)
      )
  )
}

/**
 * What is written for the existing record `contributionsToOne` go to
 * (`ExistingWrites.writeOfOneExisting`). It is the one the memo holds under
 * those contributions and the entries of the records the existing record
 * can reach, whose links it lands.
 */
const existingWriteOf = (
  lookups: Lookups,
  contributionsToOne: Arr.NonEmptyReadonlyArray<Contribution.Type>
): Option.Option<ExistingWrites.Write> =>
  WeakTupleMap.getOrInsertComputed(
    lookups.memo.existingWritesFound,
    [
      Arr.headNonEmpty(contributionsToOne),
      ...Arr.tailNonEmpty(contributionsToOne),
      ...reachableEntriesOf(lookups, existingOf(contributionsToOne)),
    ],
    () => ExistingWrites.writeOfOneExisting(lookups.table, contributionsToOne)
  )

/**
 * What is written for each existing record `contributions` go to
 * ({@link existingWriteOf}), by its stored literal. An existing record
 * nothing is written for is absent.
 */
const existingWritesOf = (
  lookups: Lookups,
  contributions: Contributions.Type
): ExistingWrites.Type =>
  HashMap.fromIterable(
    Arr.filterMap(Contributions.toEachExisting(contributions), (contributionsToOne) =>
      Option.map(
        existingWriteOf(lookups, contributionsToOne),
        (write) => [ExistingWrites.storedLiteralOf(contributionsToOne), write] as const
      )
    )
  )

/**
 * What is written for each existing record once the contributions of
 * `later` are applied after those of `earlier`. `earlierWrites` is what is
 * written for `earlier` ({@link existingWritesOf}). An existing record
 * `later` contributes nothing to keeps its write from `earlierWrites`.
 * Every other one is written with the contributions of both, `earlier`'s
 * first (`Contributions.afterContributionsAhead`).
 */
const existingWritesWithContributionsAfter = (
  lookups: Lookups,
  earlier: Contributions.Type,
  earlierWrites: ExistingWrites.Type,
  later: Contributions.Type
): ExistingWrites.Type =>
  HashMap.union(
    HashMap.removeMany(
      earlierWrites,
      Contributions.toEachExisting(later).map(ExistingWrites.storedLiteralOf)
    ),
    existingWritesOf(lookups, Contributions.afterContributionsAhead(earlier, later))
  )

/** `contributions` with what a landed record contributes, when it merges into an existing record. */
const withContributionOfLanded = (
  contributions: Contributions.Type,
  { contribution }: PlanResolution.LandedRecord
): Contributions.Type =>
  Option.match(contribution, {
    onNone: () => contributions,
    onSome: (landedContribution) =>
      Contributions.withContribution(contributions, landedContribution),
  })

/**
 * What `records` contribute to the server records they merge into, each
 * bringing its resolved resource. `records` are in merge order: all decoded
 * records or all placeholders, each in plan order. Their contributions are
 * added one after another ({@link withContributionOfLanded}).
 */
const contributionsOf = (records: readonly PlanResolution.LandedRecord[]): Contributions.Type =>
  Arr.reduce(records, Contributions.empty, withContributionOfLanded)

/** The literal references held by what `records` write when saved as new, and by `existingWrites`. */
const literalReferencesWritten = (
  records: readonly PlanResolution.LandedRecord[],
  existingWrites: ExistingWrites.Type
): HashSet.HashSet<string> =>
  HashSet.fromIterable(
    [
      ...records.filter(({ newRecordWrite }) => Option.isSome(newRecordWrite)),
      ...HashMap.values(existingWrites),
    ].flatMap(({ references }) =>
      Arr.filterMap(references, ({ reference: heldReference }) =>
        Option.fromNullable(heldReference.reference)
      )
    )
  )

/**
 * Whether `record` is left out: a placeholder
 * (`IncomingRecord.isPlaceholder`), written or linked under an id, that no
 * decoded record's write names by literal reference among `named`. Nothing
 * is written for it and its merge is not made.
 */
const isLeftOut = (
  named: HashSet.HashSet<string>,
  { entry, id }: PlanResolution.LandedRecord
): boolean =>
  IncomingRecord.isPlaceholder(entry.record) &&
  Option.exists(
    id,
    (written) => !HashSet.has(named, IncomingRecord.literalReferenceUnder(entry.record, written))
  )

/**
 * The record of `landed` resolved, `written` written for it. It is the one
 * the memo holds under `landed` and what is written, the same object while
 * neither changes.
 */
const resolvedRecordOf = (
  memo: ResolutionMemo.Type,
  landed: PlanResolution.LandedRecord,
  written: Option.Option<FhirResourceWithId>
): PlanResolution.ResolvedRecord =>
  WeakTupleMap.getOrInsertComputed(
    memo.resolvedRecordsFound,
    [landed, ...Option.toArray(written)],
    () => PlanResolution.makeRecord(landed, written)
  )

/**
 * `record` resolved when it is left out ({@link isLeftOut}), nothing written
 * for it: `Unneeded` when its choice, made alone, writes something (it is
 * saved as new, or it merges into a server record and has a field, an edit,
 * an identifier or a link to add to it), else labelled by its choice.
 */
const leftOutRecordOf = (
  lookups: Lookups,
  record: PlanResolution.LandedRecord
): PlanResolution.ResolvedRecord =>
  Option.isSome(record.newRecordWrite) ||
  HashMap.size(existingWritesOf(lookups, contributionsOf([record]))) > 0
    ? PlanResolution.makeUnneededRecord(record)
    : resolvedRecordOf(lookups.memo, record, Option.none())

/**
 * What is written for `record`, by its effective choice: save as new writes
 * its resolved resource under its id (its `newRecordWrite`); merge into
 * existing writes what `existingWrites` holds for the server record it
 * merges into, the one write every record merging into it shares; don't
 * add, or no choice, writes nothing.
 */
const writtenOf = (
  existingWrites: ExistingWrites.Type,
  record: PlanResolution.LandedRecord
): Option.Option<FhirResourceWithId> =>
  Option.flatMap(
    PlanEntry.effectiveChoice(record.entry),
    (choice): Option.Option<FhirResourceWithId> =>
      Match.value(choice).pipe(
        Match.tagsExhaustive({
          SaveAsNewRecord: () => record.newRecordWrite,
          MergeIntoExistingRecord: ({ existing }) =>
            ExistingWrites.writeFor(existingWrites, existing),
          DontAdd: () => Option.none(),
        })
      )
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
 *    resolved by that table ({@link landedRecordOf}), and the records are
 *    split once into the decoded records and the placeholders.
 * 4. The decoded records' writes are made: what is written for each server
 *    record they contribute to ({@link existingWritesOf}). A placeholder is
 *    left out unless one of those writes names it ({@link isLeftOut}).
 * 5. Each server record the remaining records merge into is written once:
 *    as the decoded records' writes have it when no placeholder that is
 *    not left out merges into it, else with those placeholders'
 *    contributions applied after the decoded records'
 *    ({@link existingWritesWithContributionsAfter}), as merge order puts
 *    decoded records first.
 * 6. Each record is resolved, in plan order ({@link writtenOf},
 *    {@link leftOutRecordOf}).
 *
 * What is written for a record:
 * - save as new: the resolved resource under its id;
 * - merge into existing: the server record with the taken fields of every
 *   record that merges into it laid over it in merge order (decoded records
 *   before placeholders, each in plan order), later winning, an edit
 *   replacing its content whole, every identifier they carry added, and each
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
 * existing record, and a resolved record are each the object the memo
 * holds under what they are found from ({@link landedRecordOf},
 * {@link existingWriteOf}, {@link resolvedRecordOf}). So a record whose
 * entry, the entries of the records its resource can reach, and what is
 * written for it are the objects they were at an earlier resolving
 * through `memo` is resolved as the same object. A placeholder that is
 * left out as unneeded is a new object each time.
 */
const resolvePlanThrough = (
  memo: ResolutionMemo.Type,
  plan: ImportPlan.Type
): PlanResolution.Type => {
  const ids = idsOf(plan)
  const lookups: Lookups = {
    memo,
    ids,
    table: landReferences(memo.now, plan, ids),
    entriesByKey: HashMap.fromIterable(
      plan.entries.map((entry) => [entry.record.key, entry] as const)
    ),
  }
  const landed = plan.entries.map((entry) => landedRecordOf(lookups, entry))
  const [decoded, placeholders] = Arr.partition(landed, ({ entry }) =>
    IncomingRecord.isPlaceholder(entry.record)
  )
  const decodedContributions = contributionsOf(decoded)
  const decodedExistingWrites = existingWritesOf(lookups, decodedContributions)
  const namedByDecodedWrites = literalReferencesWritten(decoded, decodedExistingWrites)
  const [includedPlaceholders, leftOut] = Arr.partition(placeholders, (placeholder) =>
    isLeftOut(namedByDecodedWrites, placeholder)
  )
  const existingWrites = existingWritesWithContributionsAfter(
    lookups,
    decodedContributions,
    decodedExistingWrites,
    contributionsOf(includedPlaceholders)
  )
  const leftOutKeys = HashSet.fromIterable(leftOut.map(({ entry }) => entry.record.key))
  return landed.map((record) =>
    HashSet.has(leftOutKeys, record.entry.record.key)
      ? leftOutRecordOf(lookups, record)
      : resolvedRecordOf(memo, record, writtenOf(existingWrites, record))
  )
}

/**
 * `plan` resolved at `now`, through a memo of its own
 * ({@link resolvePlanThrough}): for a caller that resolves a plan once.
 */
const resolvePlan = (now: DateTime.DateTime, plan: ImportPlan.Type): PlanResolution.Type =>
  resolvePlanThrough(ResolutionMemo.of(now, plan), plan)

export { resolvePlan, resolvePlanThrough }
