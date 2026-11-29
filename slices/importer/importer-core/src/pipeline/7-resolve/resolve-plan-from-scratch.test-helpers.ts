import { DetachedResource } from '@wildflowerhealthio/fhir-r4-adoption'
import { encodedFieldsOf, IdentifierUnion } from '@wildflowerhealthio/fhir-r4/clients'
import { IdentifierAndReference, type ReferenceType } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  type FhirResourceWithId,
  LogicalReference,
  literalReferenceOf,
  ResourceReferences,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  Array as Arr,
  type DateTime,
  HashMap,
  HashSet,
  Match,
  Option,
  pipe,
  Record,
  Schema,
} from 'effect'

import * as IncomingRecord from '../4-group/incoming-record.ts'
import type * as KeptRecord from '../merging/kept-record.ts'
import * as KeptRecords from '../merging/kept-records.ts'
import * as ImportPlan from '../plan/import-plan.ts'
import * as PlannedRecord from '../plan/planned-record.ts'
import * as RecordChoice from '../plan/record-choice.ts'
import { landReferences } from './land-references.ts'
import type * as PlanResolution from './plan-resolution.ts'
import { resolvedByFourPasses } from './reference-table.test-helpers.ts'
import * as ReferenceTable from './reference-table.ts'

/**
 * The oracle for resolving a plan: every step worked out from scratch, each
 * call, with nothing remembered from one call to the next. It resolves a
 * resource by the reference table's four passes, works out what is written
 * for each kept record anew, and builds each resolved record anew.
 * `resolvePlan` must give what this gives, deeply equal, for every plan,
 * however many plans were resolved before it.
 */

const fieldsOf = (resource: FhirResource): Record.ReadonlyRecord<string, unknown> =>
  Option.getOrThrow(encodedFieldsOf(resource))

const ownIdentifiersOf = (
  keptRecord: KeptRecord.Type
): readonly IdentifierAndReference.IdentifierType[] =>
  DetachedResource.hasIdentifier(keptRecord.kept) ? keptRecord.kept.identifier : []

const identifiersOf = (
  keptRecord: KeptRecord.Type
): readonly IdentifierAndReference.IdentifierType[] =>
  IdentifierUnion.union(
    ownIdentifiersOf(keptRecord),
    keptRecord.merges.map(({ resourceMergedIn }) => resourceMergedIn)
  )

const encodeIdentifier = Schema.encodeSync(IdentifierAndReference.IdentifierSchema)
const decodeStored = Schema.decodeUnknownSync(StoredResourceSchema)

const withTakenFields = (
  fields: Record.ReadonlyRecord<string, unknown>,
  { resourceMergedIn, fieldsTaken }: KeptRecord.Merge
): Record.ReadonlyRecord<string, unknown> =>
  HashSet.size(fieldsTaken) === 0
    ? fields
    : {
        ...fields,
        ...Record.filter(fieldsOf(resourceMergedIn), (_, field) => HashSet.has(fieldsTaken, field)),
      }

const mergesWriteSomething = (
  keptRecord: KeptRecord.Type,
  identifiers: readonly IdentifierAndReference.IdentifierType[]
): boolean =>
  keptRecord.merges.some(({ isEdit, fieldsTaken }) => isEdit || HashSet.size(fieldsTaken) > 0) ||
  identifiers.length > ownIdentifiersOf(keptRecord).length

const withMergesMade = (
  keptRecord: KeptRecord.Type,
  identifiers: readonly IdentifierAndReference.IdentifierType[]
): FhirResourceWithId => {
  const lastEdit = Arr.findLastIndex(keptRecord.merges, ({ isEdit }) => isEdit)
  const { base, fieldMerges } = Option.match(lastEdit, {
    onNone: () => ({ base: keptRecord.kept, fieldMerges: keptRecord.merges }),
    onSome: (index) => ({
      base: Arr.unsafeGet(keptRecord.merges, index).resourceMergedIn,
      fieldMerges: keptRecord.merges.slice(index + 1),
    }),
  })
  return decodeStored({
    ...Arr.reduce(fieldMerges, fieldsOf(base), withTakenFields),
    ...(DetachedResource.hasIdentifier(keptRecord.kept)
      ? { identifier: identifiers.map((identifier) => encodeIdentifier(identifier)) }
      : {}),
    id: keptRecord.kept.id,
  })
}

const linkFor = (table: ReferenceTable.Type, heldReference: ReferenceType): Option.Option<string> =>
  Option.flatMap(LogicalReference.tryFromReference(heldReference), (unlinkedReference) =>
    ReferenceTable.literalReferenceFor(table, unlinkedReference)
  )

/** What is written for `keptRecord`, worked out from scratch. */
const keptWrittenOf = (
  table: ReferenceTable.Type,
  keptRecord: KeptRecord.Type
): Option.Option<FhirResourceWithId> => {
  const identifiers = identifiersOf(keptRecord)
  const writesSomething = mergesWriteSomething(keptRecord, identifiers)
  const merged = writesSomething ? withMergesMade(keptRecord, identifiers) : keptRecord.kept
  const gainsLink = ResourceReferences.collect(merged).some(({ reference }) =>
    Option.isSome(linkFor(table, reference))
  )
  return writesSomething || gainsLink
    ? Option.some(
        ResourceReferences.mapReferences(merged, (heldReference) =>
          Option.match(linkFor(table, heldReference), {
            onNone: () => heldReference,
            onSome: (link) => ({ ...heldReference, reference: link }),
          })
        )
      )
    : Option.none()
}

const keptWritesOf = (
  table: ReferenceTable.Type,
  keptRecords: KeptRecords.Type
): KeptRecords.Writes =>
  HashMap.filterMap(keptRecords, (keptRecord) => keptWrittenOf(table, keptRecord))

const keptWritesWithMergesAfter = (
  table: ReferenceTable.Type,
  earlier: KeptRecords.Type,
  earlierWrites: KeptRecords.Writes,
  later: KeptRecords.Type
): KeptRecords.Writes =>
  HashMap.union(
    HashMap.filter(earlierWrites, (_, storedLiteral) => !HashMap.has(later, storedLiteral)),
    keptWritesOf(
      table,
      HashMap.map(later, (laterRecord, storedLiteral) =>
        Option.match(HashMap.get(earlier, storedLiteral), {
          onNone: () => laterRecord,
          onSome: (earlierRecord) => ({
            kept: earlierRecord.kept,
            merges: [...earlierRecord.merges, ...laterRecord.merges],
          }),
        })
      )
    )
  )

const idsOf = (
  plan: ImportPlan.Type
): HashMap.HashMap<PlannedRecord.Type['record']['key'], string> =>
  HashMap.fromIterable(
    Arr.filterMap(plan.records, (planned) =>
      Option.flatMap(PlannedRecord.effectiveChoice(planned), (choice) =>
        Match.value(choice).pipe(
          Match.tagsExhaustive({
            MergeIntoExistingRecord: ({ existing }) => Option.some(existing.id),
            SaveAsNewRecord: () =>
              Option.some(
                Option.isSome(planned.serverRecordUnderDerivedId)
                  ? ImportPlan.freshIdOf(plan, planned)
                  : IncomingRecord.provisionalIdOf(planned.record).id
              ),
            DontAdd: () => Option.none(),
          }),
          Option.map((id) => [planned.record.key, id] as const)
        )
      )
    )
  )

const keptRecordsOf = (records: readonly PlanResolution.LandedRecord[]): KeptRecords.Type =>
  KeptRecords.fromRecordChoices(
    records.map(({ planned, resolved }) => ({ planned, resourceMergedIn: resolved }))
  )

const newRecordWriteOf = ({
  planned,
  id,
  resolved,
}: PlanResolution.LandedRecord): Option.Option<FhirResourceWithId> =>
  pipe(
    PlannedRecord.effectiveChoice(planned),
    Option.filter(RecordChoice.is('SaveAsNewRecord')),
    Option.flatMap(() => id),
    Option.map((writtenId) => ({ ...resolved, id: writtenId }))
  )

const resourcesWritten = (
  records: readonly PlanResolution.LandedRecord[],
  keptWrites: KeptRecords.Writes
): readonly FhirResourceWithId[] => [
  ...Arr.getSomes(records.map(newRecordWriteOf)),
  ...HashMap.values(keptWrites),
]

const writtenOf = (
  keptWrites: KeptRecords.Writes,
  record: PlanResolution.LandedRecord
): Option.Option<FhirResourceWithId> =>
  Option.flatMap(
    PlannedRecord.effectiveChoice(record.planned),
    (choice): Option.Option<FhirResourceWithId> =>
      Match.value(choice).pipe(
        Match.tagsExhaustive({
          SaveAsNewRecord: () => newRecordWriteOf(record),
          MergeIntoExistingRecord: ({ existing }) =>
            HashMap.get(keptWrites, literalReferenceOf(existing)),
          DontAdd: () => Option.none(),
        })
      )
  )

const recordOf = (
  { planned, id, resolved }: PlanResolution.LandedRecord,
  label: PlanResolution.Label,
  written: Option.Option<FhirResourceWithId>
): PlanResolution.ResolvedRecord => ({
  planned,
  label,
  id,
  resolvedReferences: ResourceReferences.collect(resolved),
  written,
})

const labelOf = (
  planned: PlannedRecord.Type,
  written: Option.Option<FhirResourceWithId>
): PlanResolution.Label => {
  if (
    !Option.exists(
      PlannedRecord.effectiveChoice(planned),
      RecordChoice.is('MergeIntoExistingRecord')
    )
  ) {
    return PlannedRecord.labelOf(planned)
  }
  return Option.isSome(written) ? 'Update' : 'LinkToExisting'
}

/** `plan` resolved at `now` from scratch, as `resolvePlan` resolves it. */
const resolvePlanFromScratch = (
  plan: ImportPlan.Type,
  now: DateTime.DateTime
): PlanResolution.Type => {
  const ids = idsOf(plan)
  const table = landReferences(now, plan, ids)
  const landed = plan.records.map((planned): PlanResolution.LandedRecord => ({
    planned,
    id: HashMap.get(ids, planned.record.key),
    resolved: resolvedByFourPasses(table, PlannedRecord.reviewedResourceOf(planned)),
  }))
  const [decoded, placeholders] = Arr.partition(landed, ({ planned }) =>
    IncomingRecord.isPlaceholder(planned.record)
  )
  const decodedKept = keptRecordsOf(decoded)
  const decodedKeptWrites = keptWritesOf(table, decodedKept)
  const named = HashSet.fromIterable(
    resourcesWritten(decoded, decodedKeptWrites).flatMap((resource) =>
      Arr.filterMap(ResourceReferences.collect(resource), ({ reference }) =>
        Option.fromNullable(reference.reference)
      )
    )
  )
  const [included, leftOut] = Arr.partition(
    placeholders,
    ({ planned, id }) =>
      IncomingRecord.isPlaceholder(planned.record) &&
      Option.exists(
        id,
        (written) =>
          !HashSet.has(named, IncomingRecord.literalReferenceUnder(planned.record, written))
      )
  )
  const keptWrites = keptWritesWithMergesAfter(
    table,
    decodedKept,
    decodedKeptWrites,
    keptRecordsOf(included)
  )
  const leftOutKeys = HashSet.fromIterable(leftOut.map(({ planned }) => planned.record.key))
  return landed.map((record) => {
    if (!HashSet.has(leftOutKeys, record.planned.record.key)) {
      const written = writtenOf(keptWrites, record)
      return recordOf(record, labelOf(record.planned, written), written)
    }
    const writesAlone = Arr.isNonEmptyReadonlyArray(
      resourcesWritten([record], keptWritesOf(table, keptRecordsOf([record])))
    )
    return writesAlone
      ? recordOf(record, 'Unneeded', Option.none())
      : recordOf(record, labelOf(record.planned, Option.none()), Option.none())
  })
}

export { resolvePlanFromScratch }
