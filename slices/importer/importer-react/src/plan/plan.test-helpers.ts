/**
 * Builders for the import plan page's tests: incoming records, stored
 * resources and plan entries, built from the model's own entities.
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
  type BatchCopies,
  type PlacedResource,
  type IncomingRecord,
  ImportPlan,
  MatchedExternalReference,
  PlanEntry,
  RecordChoice,
  MatchedRecord,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import {
  defaultFormatSettings,
  type FormatKind,
  formatKinds,
} from '@wildflowerhealthio/importer-core/formats'
import {
  groupPlacedResources,
  MatchedRecords,
  suggestPlan,
} from '@wildflowerhealthio/importer-core/planning'
import { type Review, reviewOf } from '@wildflowerhealthio/importer-core/review'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, DateTime, Option, Schema } from 'effect'

import type * as AutomaticChoiceRecordRows from './automatic-choice-records/automatic-choice-record-row/automatic-choice-record-rows.ts'
import * as AutomaticChoiceSections from './automatic-choice-records/automatic-choice-sections.ts'
import * as ResourceTypeRows from './automatic-choice-records/resource-type-group/resource-type-rows.ts'
import { referencedRecordsOf } from './wording/row-text.ts'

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

/** The one record the file `fileName` brings, a copy of the resource of the wire `fields`, titled `title`. */
const incomingRecordOf = (
  fields: object,
  title: string,
  fileName = 'a.har'
): IncomingRecord.Type => {
  const resource: PlacedResource.Type['resource'] = {
    ...Schema.decodeUnknownSync(FhirResourceSchema)({ id: 'stage-id', ...fields }),
    id: null,
  }
  const copy: PlacedResource.Type = {
    origin: {
      format: 'har',
      pickedFiles: [{ id: `0:${fileName}`, fileName, bytes: new Uint8Array() }],
    },
    importerAssignedKey: `0:${fileName}/${title}`,
    title,
    isPlaceholder: false,
    resource,
    sourceUrl: Option.none(),
    provisionalId: { _tag: 'Minted', id: 'stage-id' },
  }
  return recordOfPlacedResources([copy])
}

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
): PlanEntry.Type =>
  PlanEntry.make(
    MatchedRecord.make(countingMinter(), {
      record: record,
      candidates: candidates,
      serverRecordUnderDerivedId: Option.none(),
    }),
    Suggestion.make(suggested, Suggestion.NameMatchReferenced())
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

/** A minter that counts: `minted-1`, `minted-2`, …. */
const countingMinter = (): (() => string) => {
  let minted = 0
  return () => {
    minted += 1
    return `minted-${minted}`
  }
}

/**
 * The plan of `entries`, in plan order, beside the references between their
 * records (`groupPlacedResources`), nothing found for any external reference.
 *
 * @remarks
 * Built as `planImport` builds a plan (`suggestPlan` over the records as
 * matched), then holding `entries` themselves, each with the suggestion and
 * the id if saved as new a test gave it.
 */
const planOfEntries = (entries: readonly PlanEntry.Type[]): ImportPlan.Type => {
  const recordReferences = groupPlacedResources(
    placedResourcesOf(entries.map(({ record }) => record))
  ).recordReferences
  const suggested = suggestPlan(
    MatchedRecords.make({
      records: entries,
      externalReferences: recordReferences.external.map(MatchedExternalReference.unmatched),
    }),
    recordReferences
  )
  return ImportPlan.withEntries(suggested, entries)
}

/**
 * The batch `plan`'s copies were read from: each format its copies' origins
 * name, in the order they first come, holding those copies, the files of
 * their sets, and nothing noted or unreadable.
 */
const batchCopiesOf = (plan: ImportPlan.Type): BatchCopies => ({
  formats: groupInOrder(
    placedResourcesOf(plan.entries.map(({ record }) => record)),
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

/** `plan` reviewed as the import's machine reviews it (`reviewOf`), read from {@link batchCopiesOf} under the default settings at {@link READ_AT}. */
const reviewedPlanOf = (plan: ImportPlan.Type): Review =>
  reviewOf({
    batchCopies: batchCopiesOf(plan),
    settings: defaultFormatSettings,
    readAt: READ_AT,
    plan,
  })

/** The sections of `review`'s automatic-choice records, each record titled as the plan page titles it (`referencedRecordsOf`). */
const automaticChoiceSectionsOf = (
  review: AutomaticChoiceSections.ReviewedPlan
): readonly AutomaticChoiceSections.Section[] =>
  AutomaticChoiceSections.sectionsFromReview(
    review,
    referencedRecordsOf(review.readAt, review.resolution)
  )

/** The wire of the `index`th Observation. */
const observationWire = (index: number): object => ({
  resourceType: 'Observation',
  status: 'final',
  code: { text: `Observation ${index}` },
})

/** The `index`th new Observation, suggested to be saved as new. */
const newObservationOf = (index: number): PlanEntry.Type =>
  PlanEntry.make(
    MatchedRecord.unmatched(incomingRecordOf(observationWire(index), `Observation/new-${index}`)),
    Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
  )

/** The `index`th Observation, the same as the stored one carrying its identifier, suggested to link to it, so folded. */
const storedObservationOf = (index: number): PlanEntry.Type => {
  const stored = storedOf({ ...observationWire(index), id: `s-${index}` })
  return PlanEntry.make(
    MatchedRecord.make(countingMinter(), {
      record: incomingRecordOf(observationWire(index), `Observation/same-${index}`),
      candidates: [{ resource: stored, grade: 'certain', by: 'identifier' }],
      serverRecordUnderDerivedId: Option.none(),
    }),
    Suggestion.make(
      Option.some(RecordChoice.mergeTakingNoField(stored)),
      Suggestion.OneIdentifierMatch()
    )
  )
}

/** A plan of `listedCount` new Observations, then `foldedCount` the same as stored ones. */
const observationPlanOf = (listedCount: number, foldedCount: number): ImportPlan.Type =>
  planOfEntries([
    ...Arr.makeBy(listedCount, newObservationOf),
    ...Arr.makeBy(foldedCount, (index) => storedObservationOf(listedCount + index)),
  ])

/** The Observation rows of `plan`, a plan of Observations alone. */
const observationRowsOf = (plan: ImportPlan.Type): ResourceTypeRows.Type =>
  Option.getOrThrow(
    Arr.head(
      automaticChoiceSectionsOf(reviewedPlanOf(plan)).flatMap(
        ({ rowsByResourceType }) => rowsByResourceType
      )
    )
  )

/** Every automatic-choice row of `review`, section by section, listed then folded. */
const automaticChoiceRowsOf = (
  review: AutomaticChoiceSections.ReviewedPlan
): readonly AutomaticChoiceRecordRows.Row[] =>
  automaticChoiceSectionsOf(review).flatMap(({ rowsByResourceType }) =>
    rowsByResourceType.flatMap(ResourceTypeRows.everyRowOf)
  )

export {
  automaticChoiceRowsOf,
  automaticChoiceSectionsOf,
  batchCopiesOf,
  countingMinter,
  incomingRecordOf,
  needingDecision,
  newObservationOf,
  observationPlanOf,
  observationRowsOf,
  planOfEntries,
  probableMatch,
  recordOfPlacedResources,
  READ_AT,
  reviewedPlanOf,
  storedOf,
  tyraWire,
}
