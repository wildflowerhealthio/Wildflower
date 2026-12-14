/**
 * Builders for the import plan page's tests: incoming records, stored
 * resources and plan entries, built from the model's own entities.
 *
 * @packageDocumentation
 */
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import {
  FhirResourceSchema,
  type FhirResourceWithId,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  type BatchAsRead,
  FileSet,
  type PlacedResource,
  type IncomingRecord,
  ImportPlan,
  ExternalReferenceExactMatches,
  PlanEntry,
  RecordChoice,
  RecordWithCandidates,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import {
  type FormatKind,
  formatRegistry,
  type FormatSettings,
} from '@wildflowerhealthio/importer-core/formats'
import {
  groupPlacedResources,
  RecordsWithCandidates,
  suggestPlan,
} from '@wildflowerhealthio/importer-core/planning'
import { type Review, reviewOf } from '@wildflowerhealthio/importer-core/review'
import type { FileSetNote, PickedFile } from '@wildflowerhealthio/importer-fundamentals'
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
 * One of the two mutable values of the module, written only by
 * {@link recordOfPlacedResources}.
 */
const placedResourcesByRecord = new WeakMap<IncomingRecord.Type, readonly PlacedResource.Type[]>()

/** A file set's format and picked files, which a copy, naming its file set by id, does not hold. */
interface FileSetFiles<K extends FormatKind> {
  readonly format: K
  readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>
}

/**
 * The format and picked files of each file set whose id {@link fileSetIdOf}
 * gave, which {@link batchOf} builds the file set back from.
 *
 * @remarks
 * The other mutable value of the module, written only by
 * {@link fileSetIdOf}.
 */
const fileSetFilesById = new Map<string, FileSetFiles<FormatKind>>()

/** The id of the file set of `pickedFiles`, read by `format`, remembered beside them for {@link batchOf}. */
const fileSetIdOf = <K extends FormatKind>(
  format: K,
  pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.Type>
): FileSet.Id<K> => {
  const fileSetId = FileSet.idOf(format, pickedFiles)
  fileSetFilesById.set(fileSetId, { format, pickedFiles })
  return fileSetId
}

/**
 * The format and picked files of the file set of `fileSetId`.
 *
 * @throws For an id {@link fileSetIdOf} did not give.
 */
const fileSetFilesOf = (fileSetId: string): FileSetFiles<FormatKind> =>
  Option.getOrThrowWith(
    Option.fromNullable(fileSetFilesById.get(fileSetId)),
    () => new Error(`${fileSetId} was not given by fileSetIdOf`)
  )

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
    fileSetId: fileSetIdOf('har', [{ id: `0:${fileName}`, fileName, bytes: new Uint8Array() }]),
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

/** A search that found `resources` exactly, by identifier. */
const exactMatches = (
  ...resources: Arr.NonEmptyReadonlyArray<FhirResourceWithId>
): ResourceMatch.SearchResult => ResourceMatch.ExactMatches({ resources })

/** A search that found `matches` by name. */
const fuzzyMatches = (
  ...matches: Arr.NonEmptyReadonlyArray<ResourceMatch.GradedMatch>
): ResourceMatch.SearchResult => ResourceMatch.FuzzyMatches({ matches })

/** `resource` as a `probable` fuzzy match, found by name. */
const probableMatch = (resource: FhirResourceWithId): ResourceMatch.GradedMatch => ({
  resource,
  grade: 'probable',
})

/**
 * `record` as it needs a decision: fuzzy matched to `fuzzyMatchesFound`, others
 * referencing it, and suggested `suggested` (`None` to leave it undecided).
 */
const needingDecision = (
  record: IncomingRecord.Type,
  fuzzyMatchesFound: readonly ResourceMatch.GradedMatch[],
  suggested: Option.Option<RecordChoice.Type> = Option.none()
): PlanEntry.Type =>
  PlanEntry.make(
    RecordWithCandidates.make(countingMinter(), {
      record: record,
      searchResult: Arr.isNonEmptyReadonlyArray(fuzzyMatchesFound)
        ? fuzzyMatches(...fuzzyMatchesFound)
        : ResourceMatch.NothingFound(),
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
 * Built as `planImport` builds a plan (`suggestPlan` over the records with
 * their candidates), then holding `entries` themselves, each with the suggestion and
 * the id if saved as new a test gave it.
 */
const planOfEntries = (entries: readonly PlanEntry.Type[]): ImportPlan.Type => {
  const recordReferences = groupPlacedResources(
    placedResourcesOf(entries.map(({ record }) => record))
  ).recordReferences
  const suggested = suggestPlan(
    RecordsWithCandidates.make({
      records: entries,
      externalReferenceExactMatches: ExternalReferenceExactMatches.fromEntries(
        recordReferences.external.map((externalReference) => [externalReference, []])
      ),
    }),
    recordReferences
  )
  return ImportPlan.withEntries(suggested, entries)
}

/** Each format's default settings, by tag, as the registry states them. */
const DEFAULT_SETTINGS: {
  readonly [K in FormatKind]: { readonly defaultSettings: FormatSettings[K] }
} = formatRegistry

/** The file set of `format` and `pickedFiles` read under its format's default settings, bringing `records` and noting `notes`, nothing unless given. */
const readUnderDefaultSettings = <K extends FormatKind>(
  { format, pickedFiles }: FileSetFiles<K>,
  records: readonly PlacedResource.Type[],
  notes: readonly FileSetNote.Type[] = []
): FileSet.Of<K> =>
  FileSet.read({
    format,
    pickedFiles,
    settings: DEFAULT_SETTINGS[format].defaultSettings,
    records,
    notes,
  })

/**
 * The batch `plan`'s copies were read from, but for when: a file set per
 * id its copies name, in the order they first come, each read under
 * its format's default settings, holding those copies and noting nothing,
 * and no file unread.
 */
const batchOf = (plan: ImportPlan.Type): Omit<BatchAsRead, 'readAt'> => ({
  fileSets: groupInOrder(
    placedResourcesOf(plan.entries.map(({ record }) => record)),
    ({ fileSetId }) => fileSetId
  ).map(({ key: fileSetId, items }) => readUnderDefaultSettings(fileSetFilesOf(fileSetId), items)),
  unreadableFiles: [],
  unrecognizedFiles: [],
  duplicateFiles: [],
})

/** `plan` reviewed as the import's machine reviews it (`reviewOf`), read from {@link batchOf} at {@link READ_AT}. */
const reviewedPlanOf = (plan: ImportPlan.Type): Review =>
  reviewOf({ ...batchOf(plan), readAt: READ_AT, plan })

/** The sections of `review`'s automatic-choice records, each record titled as the plan page titles it (`referencedRecordsOf`). */
const automaticChoiceSectionsOf = (
  review: AutomaticChoiceSections.ReviewedPlan
): AutomaticChoiceSections.Sections =>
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
    RecordWithCandidates.nothingFound(
      incomingRecordOf(observationWire(index), `Observation/new-${index}`)
    ),
    Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
  )

/** The `index`th Observation, the same as the stored one carrying its identifier, suggested to link to it, so folded. */
const storedObservationOf = (index: number): PlanEntry.Type => {
  const stored = storedOf({ ...observationWire(index), id: `s-${index}` })
  return PlanEntry.make(
    RecordWithCandidates.make(countingMinter(), {
      record: incomingRecordOf(observationWire(index), `Observation/same-${index}`),
      searchResult: ResourceMatch.ExactMatches({ resources: [stored] }),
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
      AutomaticChoiceSections.rowsByResourceTypeOf(automaticChoiceSectionsOf(reviewedPlanOf(plan)))
    )
  )

/** Every automatic-choice row of `review`, section by section, listed then folded. */
const automaticChoiceRowsOf = (
  review: AutomaticChoiceSections.ReviewedPlan
): readonly AutomaticChoiceRecordRows.Row[] =>
  AutomaticChoiceSections.rowsByResourceTypeOf(automaticChoiceSectionsOf(review)).flatMap(
    ResourceTypeRows.everyRowOf
  )

export {
  automaticChoiceRowsOf,
  automaticChoiceSectionsOf,
  batchOf,
  countingMinter,
  exactMatches,
  fileSetIdOf,
  fuzzyMatches,
  incomingRecordOf,
  needingDecision,
  newObservationOf,
  observationPlanOf,
  observationRowsOf,
  planOfEntries,
  probableMatch,
  recordOfPlacedResources,
  READ_AT,
  readUnderDefaultSettings,
  reviewedPlanOf,
  storedOf,
  tyraWire,
}
