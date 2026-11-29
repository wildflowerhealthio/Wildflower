/**
 * Resolve a plan: which id each record of an import plan is written under,
 * what each choice writes, and when a placeholder is written.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, type DateTime, HashMap, HashSet, Match, Option, pipe } from 'effect'

import * as Memo from '../../memo.ts'
import * as IncomingRecord from '../4-group/incoming-record.ts'
import type * as RecordKey from '../4-group/record-key.ts'
import * as KeptRecords from '../merging/kept-records.ts'
import * as ImportPlan from '../plan/import-plan.ts'
import * as PlannedRecord from '../plan/planned-record.ts'
import * as RecordChoice from '../plan/record-choice.ts'
import { collectedReferencesOf } from './collected-references.ts'
import * as KeptRecordWrites from './kept-record-writes.ts'
import { landReferences } from './land-references.ts'
import * as PlanResolution from './plan-resolution.ts'
import * as ReferenceTable from './reference-table.ts'

/**
 * The id `planned`, a record of `plan`, is saved as new under: the id Place
 * gave it, unless a server record sits under that id, when it is the fresh
 * id the plan holds for it (`ImportPlan.freshIdOf`).
 */
const newRecordIdOf = (plan: ImportPlan.Type, planned: PlannedRecord.Type): string =>
  Option.isSome(planned.serverRecordUnderDerivedId)
    ? ImportPlan.freshIdOf(plan, planned)
    : IncomingRecord.provisionalIdOf(planned.record).id

/**
 * The id each record of `plan` that is written or linked is written under or
 * links to: the server record's for merge into existing, the new record's for save
 * as new ({@link newRecordIdOf}).
 */
const idsOf = (plan: ImportPlan.Type): HashMap.HashMap<RecordKey.Type, string> =>
  HashMap.fromIterable(
    Arr.filterMap(plan.records, (planned) =>
      Option.flatMap(PlannedRecord.effectiveChoice(planned), (choice) =>
        Match.value(choice).pipe(
          Match.tagsExhaustive({
            MergeIntoExistingRecord: ({ existing }) => Option.some(existing.id),
            SaveAsNewRecord: () => Option.some(newRecordIdOf(plan, planned)),
            DontAdd: () => Option.none(),
          }),
          Option.map((id) => [planned.record.key, id] as const)
        )
      )
    )
  )

/**
 * Each server record `records` merge into, with every one of their merges
 * (`KeptRecords.fromRecordChoices`), each record bringing its resolved
 * resource.
 */
const keptRecordsOf = (records: readonly PlanResolution.LandedRecord[]): KeptRecords.Type =>
  KeptRecords.fromRecordChoices(
    records.map(({ planned, resolved }) => ({ planned, resourceMergedIn: resolved }))
  )

/**
 * Each resolved resource as written for a record saved as new, by the
 * resolved resource and the id it is written under.
 *
 * @remarks
 * The one mutable value of the module, private to it and written only by
 * {@link newRecordWriteOf}.
 */
const newRecordWrites = Memo.make<FhirResourceWithId>()

/**
 * What is written for `record` when it is saved as new: its resolved
 * resource under its id, the same object each time for the same resolved
 * resource and id.
 */
const newRecordWriteOf = ({
  planned,
  id,
  resolved,
}: PlanResolution.LandedRecord): Option.Option<FhirResourceWithId> =>
  pipe(
    PlannedRecord.effectiveChoice(planned),
    Option.filter(RecordChoice.is('SaveAsNewRecord')),
    Option.flatMap(() => id),
    Option.map((writtenId) =>
      Memo.getOrWorkOut(newRecordWrites, [resolved, writtenId], () => ({
        ...resolved,
        id: writtenId,
      }))
    )
  )

/**
 * Every resource `records` write between them, beside `keptWrites`, what is
 * written for each server record they merge into: each record saved as new
 * ({@link newRecordWriteOf}), and each of `keptWrites`.
 */
const resourcesWritten = (
  records: readonly PlanResolution.LandedRecord[],
  keptWrites: KeptRecordWrites.Writes
): readonly FhirResourceWithId[] => [
  ...Arr.getSomes(records.map(newRecordWriteOf)),
  ...HashMap.values(keptWrites),
]

/** The literal references `resources` hold, at any depth. */
const literalReferencesIn = (resources: readonly FhirResourceWithId[]): HashSet.HashSet<string> =>
  HashSet.fromIterable(
    resources.flatMap((resource) =>
      Arr.filterMap(collectedReferencesOf(resource), ({ reference: heldReference }) =>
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
  { planned, id }: PlanResolution.LandedRecord
): boolean =>
  IncomingRecord.isPlaceholder(planned.record) &&
  Option.exists(
    id,
    (written) => !HashSet.has(named, IncomingRecord.literalReferenceUnder(planned.record, written))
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
    resourcesWritten([record], KeptRecordWrites.writesOf(table, keptRecordsOf([record])))
  )
    ? PlanResolution.makeUnneededRecord(record)
    : PlanResolution.makeRecord(record, Option.none())

/**
 * What is written for `record`, by its effective choice: save as new writes
 * its resolved resource under its id ({@link newRecordWriteOf}); merge into
 * existing writes what `keptWrites` holds for the server record it merges
 * into, the one write every record merging into it shares; don't add, or no
 * choice, writes nothing.
 */
const writtenOf = (
  keptWrites: KeptRecordWrites.Writes,
  record: PlanResolution.LandedRecord
): Option.Option<FhirResourceWithId> =>
  Option.flatMap(
    PlannedRecord.effectiveChoice(record.planned),
    (choice): Option.Option<FhirResourceWithId> =>
      Match.value(choice).pipe(
        Match.tagsExhaustive({
          SaveAsNewRecord: () => newRecordWriteOf(record),
          MergeIntoExistingRecord: ({ existing }) =>
            KeptRecordWrites.writeFor(keptWrites, existing),
          DontAdd: () => Option.none(),
        })
      )
  )

/**
 * `plan` resolved at `now`.
 *
 * @param plan - The plan, the reviewer's choices made
 * @param now - The instant the name a stub shows a person by is the one they
 *   go by at (`landReferences`)
 * @returns The resolution, a plain function of `plan` and `now`: a record
 *   saved as new over a server record under the id Place gave it is written
 *   under the fresh id the plan holds for it, so resolving one plan at one
 *   instant always gives the same resolution.
 *
 * @remarks
 * In order:
 * 1. Every record that is written or linked gets its id ({@link idsOf}).
 * 2. The plan's choices say where a reference to each record lands
 *    (`landReferences`).
 * 3. Each record as reviewed, its edit or its resource, has its references
 *    resolved by that table, and the records are split once into the
 *    decoded records and the placeholders.
 * 4. The decoded records' writes are worked out (each server record they
 *    merge into, `KeptRecordWrites.writesOf`), and a placeholder is left out
 *    unless one of those writes names it ({@link isLeftOut}).
 * 5. Each server record the remaining records merge into is written once:
 *    as the decoded records' writes have it when no placeholder that is
 *    not left out merges into it, else with those placeholders' merges
 *    made after the decoded records' (`KeptRecordWrites.writesWithMergesAfter`),
 *    as merge order puts decoded records first.
 * 6. Each record is resolved, in plan order ({@link writtenOf},
 *    {@link leftOutRecordOf}).
 *
 * What is written for a record:
 * - save as new: the resolved resource under its id;
 * - merge into existing: the kept record with the taken fields of every
 *   record that merges into it laid over it in merge order (decoded records
 *   before placeholders, each in plan order), later winning, an edit
 *   replacing its content whole, every identifier they carry added, and each
 *   of its unlinked references linked where the table lands it on a literal;
 *   nothing when none of them takes a field, edits it or adds an identifier
 *   and no reference gains its link (`KeptRecordWrites.writtenOf`);
 * - don't add, and no choice: nothing.
 *
 * A record that is left out has nothing written and its merge is not made.
 * It is unneeded (`PlanResolution.makeUnneededRecord`) when its choice
 * would have written something, else labelled by its choice.
 *
 * A resolved record is the same object as before when its planned record,
 * label, id, write and resolved resource are; its resolved resource is the
 * one its resource as reviewed was given when it was last resolved, if
 * every place of it lands as it did then. So after one record's choice
 * changes, a record that neither names it nor shares a server record with
 * it is the same object, but for a placeholder it names, whose label and
 * write follow whether a written record still names it; and only the last
 * resolution of a resource is kept, so after a choice changes and changes
 * back, a record naming that record is a new object, equal to the one
 * before.
 */
const resolvePlan = (plan: ImportPlan.Type, now: DateTime.DateTime): PlanResolution.Type => {
  const ids = idsOf(plan)
  const table = landReferences(now, plan, ids)
  const landed = plan.records.map((planned): PlanResolution.LandedRecord => ({
    planned,
    id: HashMap.get(ids, planned.record.key),
    resolved: ReferenceTable.resolve(table, PlannedRecord.reviewedResourceOf(planned)),
  }))
  const [decoded, placeholders] = Arr.partition(landed, ({ planned }) =>
    IncomingRecord.isPlaceholder(planned.record)
  )
  const decodedKept = keptRecordsOf(decoded)
  const decodedKeptWrites = KeptRecordWrites.writesOf(table, decodedKept)
  const namedByDecodedWrites = literalReferencesIn(resourcesWritten(decoded, decodedKeptWrites))
  const [includedPlaceholders, leftOut] = Arr.partition(placeholders, (placeholder) =>
    isLeftOut(namedByDecodedWrites, placeholder)
  )
  const keptWrites = KeptRecordWrites.writesWithMergesAfter(
    table,
    decodedKept,
    decodedKeptWrites,
    keptRecordsOf(includedPlaceholders)
  )
  const leftOutKeys = HashSet.fromIterable(leftOut.map(({ planned }) => planned.record.key))
  return landed.map((record) =>
    HashSet.has(leftOutKeys, record.planned.record.key)
      ? leftOutRecordOf(table, record)
      : PlanResolution.makeRecord(record, writtenOf(keptWrites, record))
  )
}

export { resolvePlan }
