/**
 * Builders for the import plan page's tests: incoming records, stored
 * resources and planned records, built from the model's own entities.
 *
 * @packageDocumentation
 */
import type { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  FhirResourceSchema,
  type FhirResourceWithId,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  ComparableReferences,
  type BatchCopies,
  type FormatKind,
  formatKinds,
  type PlacedResource,
  groupPlacedResources,
  type IncomingRecord,
  ImportPlan,
  MatchedExternalReference,
  PlannedRecord,
  RecordChoice,
  resolvePlan,
  MatchedRecord,
  Suggestion,
  possibleMergesOf,
} from '@wildflowerhealthio/importer-core'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, DateTime, Option, Schema } from 'effect'

import type * as PlanSections from './plan-sections.ts'

/**
 * The placed resources each record these builders made was made of, which a
 * record does not hold.
 *
 * @remarks
 * The one mutable value of the module, written only by
 * {@link recordOfPlacedResources}.
 */
const placedResourcesByRecord = new WeakMap<IncomingRecord.Type, readonly PlacedResource.Type[]>()

/** The one record `placedResources` make, remembered beside them for {@link placedResourcesOf}. */
const recordOfPlacedResources = (
  placedResources: readonly PlacedResource.Type[]
): IncomingRecord.Type => {
  const record = Option.getOrThrow(Arr.head(groupPlacedResources(placedResources).records))
  placedResourcesByRecord.set(record, placedResources)
  return record
}

/**
 * The placed resources `records` were made of, record after record.
 *
 * @throws For a record {@link recordOfPlacedResources} did not make.
 */
const placedResourcesOf = (
  records: readonly IncomingRecord.Type[]
): readonly PlacedResource.Type[] =>
  records.flatMap((record) =>
    Option.getOrThrowWith(
      Option.fromNullable(placedResourcesByRecord.get(record)),
      () => new Error(`${record.title} was not made by recordOfPlacedResources`)
    )
  )

/** The one record of the copy `copy`. */
const recordOfCopy = (copy: PlacedResource.Type): IncomingRecord.Type =>
  recordOfPlacedResources([copy])

/** A copy, from the file `fileName`, of the resource of the wire `fields`, titled `title`; a placeholder when `isPlaceholder`. */
const copyOf = (
  fields: object,
  title: string,
  fileName: string,
  isPlaceholder: boolean
): PlacedResource.Type => ({
  origin: {
    format: 'har',
    pickedFiles: [{ id: `0:${fileName}`, fileName, bytes: new Uint8Array() }],
  },
  importerAssignedKey: `0:${fileName}/${title}`,
  title,
  isPlaceholder,
  resource: {
    ...Schema.decodeUnknownSync(FhirResourceSchema)({ id: 'stage-id', ...fields }),
    id: null,
  },
  sourceUrl: Option.none(),
  provisionalId: { _tag: 'Minted', id: 'stage-id' },
})

/** The one record the file `fileName` brings, a copy of the resource of the wire `fields`, titled `title`. */
const incomingRecordOf = (fields: object, title: string, fileName = 'a.har'): IncomingRecord.Type =>
  recordOfCopy(copyOf(fields, title, fileName, false))

/** The record `a.har` brings only as a placeholder, a stub of the resource of the wire `fields` some record names, titled `title`. */
const placeholderRecordOf = (fields: object, title: string): IncomingRecord.Type =>
  recordOfCopy(copyOf(fields, title, 'a.har', true))

/** A stored resource of the wire `fields`, decoded. */
const storedOf = (fields: object): FhirResourceWithId =>
  Schema.decodeUnknownSync(StoredResourceSchema)(fields)

/** `resource` as a `probable` match found by name. */
const probableMatch = (resource: FhirResourceWithId): ResourceMatch.Candidate => ({
  resource,
  grade: 'probable',
  by: 'name',
})

/**
 * `record` as it needs a decision: matched by name to `candidates`, others
 * referencing it, and suggested `suggested` (`None` to leave it undecided).
 */
const needingDecision = (
  record: IncomingRecord.Type,
  candidates: readonly ResourceMatch.Candidate[],
  suggested: Option.Option<RecordChoice.Type> = Option.none()
): PlannedRecord.Type =>
  PlannedRecord.make(
    MatchedRecord.make({
      record: record,
      candidates: candidates,
      serverRecordUnderDerivedId: Option.none(),
    }),
    Suggestion.make(suggested, Suggestion.NameMatchReferenced())
  )

/** The record of the wire `fields` that `a.har` brings, titled `title`, nothing found for it, suggested to be saved as new. */
const suggestedNewOf = (fields: object, title: string): PlannedRecord.Type =>
  PlannedRecord.make(
    MatchedRecord.unmatched(incomingRecordOf(fields, title)),
    Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
  )

/** Tyra Banks's Patient wire, born 1990-01-02, with `fields` over it. */
const tyraWire = (fields: object = {}): object => ({
  resourceType: 'Patient',
  name: [{ family: 'Banks', given: ['Tyra'] }],
  birthDate: '1990-01-02',
  ...fields,
})

/** When the tests' plans are read: the instant a person's name in use is judged at. */
const READ_AT = DateTime.unsafeMake('2026-11-27T12:00:00Z')

/** The registered format named `format`; a test's copies are only ever of one. */
const formatKindOf = (format: string): FormatKind =>
  Option.getOrThrow(Arr.findFirst(formatKinds, (kind) => kind === format))

/**
 * The plan of `records`, in plan order, beside the references between them
 * (`groupPlacedResources`), nothing found for any external reference, its fresh
 * ids drawn `minted-1`, `minted-2`, … as `planImport` draws them.
 */
const planOfRecords = (records: readonly PlannedRecord.Type[]): ImportPlan.Type => {
  const recordReferences = groupPlacedResources(
    placedResourcesOf(records.map(({ record }) => record))
  ).recordReferences
  let drawn = 0
  return ImportPlan.drawFreshIds(
    ImportPlan.make({
      records,
      comparableReferences: ComparableReferences.of(records),
      recordReferences,
      matchedExternalReferences: recordReferences.external.map(MatchedExternalReference.unmatched),
    }),
    () => {
      drawn += 1
      return `minted-${drawn}`
    }
  )
}

/**
 * The batch `plan`'s copies were read from: each format its copies' origins
 * name, in the order they first come, holding those copies, the files of
 * their sets, and nothing noted or unreadable.
 */
const batchCopiesOf = (plan: ImportPlan.Type): BatchCopies => ({
  formats: groupInOrder(
    placedResourcesOf(plan.records.map(({ record }) => record)),
    ({ origin }) => origin.format
  ).map(({ key, items }) => ({
    format: formatKindOf(key),
    files: Arr.dedupeWith(
      items.flatMap(({ origin }) => origin.pickedFiles),
      (left, right) => left.id === right.id
    ),
    copies: items,
    notes: [],
    unreadableFiles: [],
  })),
  unrecognizedFiles: [],
})

/** `plan` reviewed as an import's state reviews it, read and resolved at {@link READ_AT} from {@link batchCopiesOf}. */
const reviewedPlanOf = (plan: ImportPlan.Type): PlanSections.ReviewedPlan => ({
  batchCopies: batchCopiesOf(plan),
  plan,
  resolution: resolvePlan(plan, READ_AT),
  possibleMerges: possibleMergesOf(plan),
  readAt: READ_AT,
})

export {
  batchCopiesOf,
  incomingRecordOf,
  needingDecision,
  placeholderRecordOf,
  planOfRecords,
  probableMatch,
  recordOfPlacedResources,
  READ_AT,
  reviewedPlanOf,
  storedOf,
  suggestedNewOf,
  tyraWire,
}
