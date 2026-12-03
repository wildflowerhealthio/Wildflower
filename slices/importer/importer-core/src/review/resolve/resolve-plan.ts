/**
 * Resolve a plan: which id each record of an import plan is written under,
 * what each choice writes, and when a placeholder is written.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, ResourceReferences } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, type DateTime, HashMap, HashSet, Match, Option, pipe } from 'effect'

import type * as ImportPlan from '../../domain/plan/import-plan.ts'
import * as PlanEntry from '../../domain/plan/plan-entry.ts'
import * as RecordChoice from '../../domain/plan/record-choice.ts'
import * as IncomingRecord from '../../domain/records/incoming-record.ts'
import type * as RecordKey from '../../domain/records/record-key.ts'
import * as Contributions from '../../merging/contributions.ts'
import * as ExistingWrites from './existing-writes.ts'
import { landReferences } from './land-references.ts'
import * as PlanResolution from './plan-resolution.ts'
import * as ReferenceTable from './reference-table.ts'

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

/** `contributions` with what a landed record contributes, bringing its resolved resource. */
const withContributionOfLanded = (
  contributions: Contributions.Type,
  { entry, resolved }: PlanResolution.LandedRecord
): Contributions.Type => Contributions.withContributionOf(contributions, entry, resolved)

/**
 * What `records` contribute to the server records they merge into, each
 * bringing its resolved resource. The records are put in merge order
 * (`IncomingRecord.inMergeOrder`), and their contributions are added one
 * after another ({@link withContributionOfLanded}).
 */
const contributionsOf = (records: readonly PlanResolution.LandedRecord[]): Contributions.Type =>
  Arr.reduce(
    IncomingRecord.inMergeOrder(records, ({ entry }) => entry.record),
    Contributions.empty,
    withContributionOfLanded
  )

/** What is written for `record` when it is saved as new: its resolved resource under its id. */
const newRecordWriteOf = ({
  entry,
  id,
  resolved,
}: PlanResolution.LandedRecord): Option.Option<FhirResourceWithId> =>
  pipe(
    PlanEntry.effectiveChoice(entry),
    Option.filter(RecordChoice.is('SaveAsNewRecord')),
    Option.flatMap(() => id),
    Option.map((writtenId) => ({ ...resolved, id: writtenId }))
  )

/**
 * Every resource `records` write between them, beside `existingWrites`,
 * what is written for each server record they merge into: each record saved
 * as new ({@link newRecordWriteOf}), and each of `existingWrites`.
 */
const resourcesWritten = (
  records: readonly PlanResolution.LandedRecord[],
  existingWrites: ExistingWrites.Type
): readonly FhirResourceWithId[] => [
  ...Arr.getSomes(records.map(newRecordWriteOf)),
  ...HashMap.values(existingWrites),
]

/** The literal references `resources` hold, at any depth. */
const literalReferencesIn = (resources: readonly FhirResourceWithId[]): HashSet.HashSet<string> =>
  HashSet.fromIterable(
    resources.flatMap((resource) =>
      Arr.filterMap(ResourceReferences.collect(resource), ({ reference: heldReference }) =>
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
 * `record` resolved when it is left out ({@link isLeftOut}), nothing written
 * for it: `Unneeded` when its choice, made alone, writes something (it is
 * saved as new, or it merges into a server record and has a field, an edit,
 * an identifier or a link to add to it), else labelled by its choice.
 */
const leftOutRecordOf = (
  table: ReferenceTable.Type,
  record: PlanResolution.LandedRecord
): PlanResolution.ResolvedRecord =>
  Arr.isNonEmptyReadonlyArray(
    resourcesWritten([record], ExistingWrites.writesOf(table, contributionsOf([record])))
  )
    ? PlanResolution.makeUnneededRecord(record)
    : PlanResolution.makeRecord(record, Option.none())

/**
 * What is written for `record`, by its effective choice: save as new writes
 * its resolved resource under its id ({@link newRecordWriteOf}); merge into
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
          SaveAsNewRecord: () => newRecordWriteOf(record),
          MergeIntoExistingRecord: ({ existing }) =>
            ExistingWrites.writeFor(existingWrites, existing),
          DontAdd: () => Option.none(),
        })
      )
  )

/**
 * `plan` resolved at `now`.
 *
 * @param now - The instant the name a stub shows a person by is the one they
 *   go by at (`landReferences`)
 * @param plan - The plan, the reviewer's choices made
 * @returns The resolution, a pure function of `now` and `plan`. A record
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
 *    resolved by that table, and the records are split once into the
 *    decoded records and the placeholders.
 * 4. The decoded records' writes are made: what is written for each server
 *    record they contribute to (`ExistingWrites.writesOf`). A placeholder is
 *    left out unless one of those writes names it ({@link isLeftOut}).
 * 5. Each server record the remaining records merge into is written once:
 *    as the decoded records' writes have it when no placeholder that is
 *    not left out merges into it, else with those placeholders'
 *    contributions applied after the decoded records'
 *    (`ExistingWrites.writesWithContributionsAfter`), as merge order puts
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
 *   and no reference gains its link (`ExistingWrites.writesOf`);
 * - don't add, and no choice: nothing.
 *
 * A record that is left out has nothing written and its merge is not made.
 * It is unneeded (`PlanResolution.makeUnneededRecord`) when its choice
 * would have written something, else labelled by its choice.
 */
const resolvePlan = (now: DateTime.DateTime, plan: ImportPlan.Type): PlanResolution.Type => {
  const ids = idsOf(plan)
  const table = landReferences(now, plan, ids)
  const landed = plan.entries.map((entry): PlanResolution.LandedRecord => ({
    entry,
    id: HashMap.get(ids, entry.record.key),
    resolved: ReferenceTable.resolve(table, PlanEntry.reviewedResourceOf(entry)),
  }))
  const [decoded, placeholders] = Arr.partition(landed, ({ entry }) =>
    IncomingRecord.isPlaceholder(entry.record)
  )
  const decodedContributions = contributionsOf(decoded)
  const decodedExistingWrites = ExistingWrites.writesOf(table, decodedContributions)
  const namedByDecodedWrites = literalReferencesIn(resourcesWritten(decoded, decodedExistingWrites))
  const [includedPlaceholders, leftOut] = Arr.partition(placeholders, (placeholder) =>
    isLeftOut(namedByDecodedWrites, placeholder)
  )
  const existingWrites = ExistingWrites.writesWithContributionsAfter(
    table,
    decodedContributions,
    decodedExistingWrites,
    contributionsOf(includedPlaceholders)
  )
  const leftOutKeys = HashSet.fromIterable(leftOut.map(({ entry }) => entry.record.key))
  return landed.map((record) =>
    HashSet.has(leftOutKeys, record.entry.record.key)
      ? leftOutRecordOf(table, record)
      : PlanResolution.makeRecord(record, writtenOf(existingWrites, record))
  )
}

export { resolvePlan }
