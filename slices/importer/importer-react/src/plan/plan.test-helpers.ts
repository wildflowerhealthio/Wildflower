/**
 * Builders for the import plan page's tests: incoming records, stored
 * resources and plan entries, built from `importer-core`'s own models.
 *
 * @packageDocumentation
 */
import { ResourceMatch, MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
import {
  FhirResourceSchema,
  type FhirResourceWithId,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  type BatchAsRead,
  FileSet,
  FileSetRecord,
  type IncomingRecord,
  ImportPlan,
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
import { type Review, ReviewMachine } from '@wildflowerhealthio/importer-core/review'
import {
  incomingRecordOfFileSetRecords,
  planOf,
  recordWithCandidatesGraded,
} from '@wildflowerhealthio/importer-core/testing'
import {
  type FileSetNote,
  type PickedFile,
  FileSetId,
  sha256Base64,
} from '@wildflowerhealthio/importer-fundamentals'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, DateTime, Effect, Option, Schema } from 'effect'

import type * as AutomaticChoiceRecordRows from './automatic-choice-records/automatic-choice-record-row/automatic-choice-record-rows.ts'
import * as AutomaticChoiceSections from './automatic-choice-records/automatic-choice-sections.ts'
import * as ResourceTypeRows from './automatic-choice-records/resource-type-group/resource-type-rows.ts'
import * as PlanPageMemo from './plan-page-memo.ts'

/**
 * The file-set records each record these builders made was made of, which a
 * record does not hold.
 *
 * @remarks
 * One of the two mutable values of the module, written only by
 * {@link recordOfFileSetRecords} and {@link suggestedPlanOf}.
 */
const fileSetRecordsByRecord = new WeakMap<IncomingRecord.Type, readonly FileSetRecord.Type[]>()

/** The content hash of no bytes, which every {@link emptyPickedFile} carries. */
const NO_BYTES_CONTENT_HASH = await Effect.runPromise(sha256Base64(new Uint8Array()))

/** The picked file `fileName`, picked `position`th, of no bytes, with their content hash. */
const emptyPickedFile = (position: number, fileName: string): PickedFile.WithContentHash => ({
  id: `${position}:${fileName}`,
  fileName,
  bytes: new Uint8Array(),
  lastModified: Option.none(),
  contentHash: NO_BYTES_CONTENT_HASH,
})

/** A file set's format and picked files, which a file-set record, naming its file set by id, does not hold. */
interface FileSetFiles<K extends FormatKind> {
  readonly format: K
  readonly pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.WithContentHash>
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
  pickedFiles: Arr.NonEmptyReadonlyArray<PickedFile.WithContentHash>
): FileSetId.Type<K> => {
  const fileSetId = FileSetId.make(format, pickedFiles)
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

/** The one record `fileSetRecords` make, remembered beside them for {@link fileSetRecordsOf}. */
const recordOfFileSetRecords = (
  fileSetRecords: readonly FileSetRecord.Type[]
): IncomingRecord.Type => {
  const record = incomingRecordOfFileSetRecords(fileSetRecords)
  fileSetRecordsByRecord.set(record, fileSetRecords)
  return record
}

/**
 * The file-set records `records` were made of, record after record.
 *
 * @throws For a record {@link recordOfFileSetRecords} did not make.
 */
const fileSetRecordsOf = (records: readonly IncomingRecord.Type[]): readonly FileSetRecord.Type[] =>
  records.flatMap((record) =>
    Option.getOrThrowWith(
      Option.fromNullable(fileSetRecordsByRecord.get(record)),
      () => new Error(`${record.designation} was not made by recordOfFileSetRecords`)
    )
  )

/** The one record the file `fileName` brings, a file-set record of the resource of the wire `fields`, designated `designation`, under an id minted for it. */
const incomingRecordOf = (
  fields: object,
  designation: string,
  fileName = 'a.har'
): IncomingRecord.Type => {
  const resource: FileSetRecord.Type['resource'] = {
    ...Schema.decodeUnknownSync(FhirResourceSchema)({ id: 'stage-id', ...fields }),
    id: null,
  }
  const fileSetRecord = FileSetRecord.fromParts({
    fileSetId: fileSetIdOf('har', [emptyPickedFile(0, fileName)]),
    fileSetAsOf: Option.none(),
    batchScopedKey: `0:${fileName}/${designation}`,
    designation,
    isImplied: false,
    resource,
    sourceUrl: Option.none(),
    provisionalId: { _tag: 'Minted', id: `minted/${fileName}/${designation}` },
  })
  return recordOfFileSetRecords([fileSetRecord])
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
  basis: MatchBasis.ByNameOnly({ nameAgreement: 'family and given' }),
})

/**
 * `record` beside what its search found, `searchResult`, with nothing under
 * its derived id and its matches graded; an id it draws comes from `mintId`.
 */
const recordFoundBySearch = (
  mintId: () => string,
  record: IncomingRecord.Type,
  searchResult: ResourceMatch.SearchResult
): RecordWithCandidates.Type =>
  recordWithCandidatesGraded(mintId, {
    record,
    searchResult,
    serverRecordUnderDerivedId: Option.none(),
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
    recordWithCandidatesGraded(countingMinter(), {
      record: record,
      searchResult: Arr.isNonEmptyReadonlyArray(fuzzyMatchesFound)
        ? fuzzyMatches(...fuzzyMatchesFound)
        : ResourceMatch.NothingFound(),
      serverRecordUnderDerivedId: Option.none(),
    }),
    Suggestion.make(suggested, Suggestion.MatchNotCertain())
  )

/** Tyra Banks's Patient wire, born 1990-01-02, with `fields` over it. */
const tyraWire = (fields: object = {}): object => ({
  resourceType: 'Patient',
  name: [{ family: 'Banks', given: ['Tyra'] }],
  birthDate: '1990-01-02',
  ...fields,
})

/** When the tests' plans are read: the instant a person's name in use is judged at, in the reader's time zone, which the page dates an instant in. */
const READ_AT = DateTime.unsafeMakeZoned('2026-11-27T12:00:00Z', { timeZone: 'America/Toronto' })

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
 * records, nothing found for any external reference.
 *
 * @remarks
 * Built as `planImport` builds a plan, from the file-set records the
 * entries' records were made of, with each entry's record and what was
 * found for it as its record with candidates (`importer-core/testing`'s
 * `planOf`), then holding `entries` themselves, each with the suggestion
 * and the id if saved as new a test gave it.
 */
const planOfEntries = (entries: readonly PlanEntry.Type[]): ImportPlan.Type =>
  ImportPlan.withEntries(
    planOf(fileSetRecordsOf(entries.map(({ record }) => record)), () =>
      entries.map(recordWithCandidatesOf)
    ),
    entries
  )

/**
 * The plan of `found`'s records, each beside the search result found for
 * it, and each suggested as planning suggests it (`importer-core/testing`'s
 * `planOf`). Each record the plan holds is made of its file-set records
 * again, so it is remembered beside them for {@link fileSetRecordsOf}.
 */
const suggestedPlanOf = (
  found: readonly (readonly [IncomingRecord.Type, ResourceMatch.SearchResult])[]
): ImportPlan.Type => {
  const foundByDesignation = new Map(
    found.map(([record, searchResult]) => [record.designation, { record, searchResult }])
  )
  return planOf(fileSetRecordsOf(found.map(([record]) => record)), (records) =>
    records.map((record) => {
      const { record: asFound, searchResult } = Option.getOrThrow(
        Option.fromNullable(foundByDesignation.get(record.designation))
      )
      fileSetRecordsByRecord.set(record, fileSetRecordsOf([asFound]))
      return { record, searchResult, serverRecordUnderDerivedId: Option.none() }
    })
  )
}

/** `entry`'s record beside what was found for it; an id it draws is the entry's id if saved as new. */
const recordWithCandidatesOf = (entry: PlanEntry.Type): RecordWithCandidates.Type =>
  RecordWithCandidates.make(() => entry.idIfSavedAsNew, entry, entry.matches)

/** Each format's default settings, by tag, as the registry states them. */
const DEFAULT_SETTINGS: {
  readonly [K in FormatKind]: { readonly defaultSettings: FormatSettings[K] }
} = formatRegistry

/** The file set of `format` and `pickedFiles` read under its format's default settings, bringing `records` and noting `notes`, nothing unless given. */
const readUnderDefaultSettings = <K extends FormatKind>(
  { format, pickedFiles }: FileSetFiles<K>,
  records: readonly FileSetRecord.Type[],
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
 * The batch `plan`'s file-set records were read from, but for when: a file set per
 * id its file-set records name, in the order they first come, each read under
 * its format's default settings, holding those file-set records and noting nothing,
 * and no file unread.
 */
const batchOf = (plan: ImportPlan.Type): Omit<BatchAsRead, 'readAt'> => ({
  fileSets: groupInOrder(
    fileSetRecordsOf(plan.entries.map(({ record }) => record)),
    ({ fileSetId }) => fileSetId
  ).map(({ key: fileSetId, items }) => readUnderDefaultSettings(fileSetFilesOf(fileSetId), items)),
  unreadableFiles: [],
  unrecognizedFiles: [],
  duplicateFiles: [],
})

/** `plan` reviewed as the Review machine starts reviewing it (`ReviewMachine.startReviewing`), read from {@link batchOf} at {@link READ_AT}. */
const reviewedPlanOf = (plan: ImportPlan.Type): Review =>
  ReviewMachine.startReviewing({ ...batchOf(plan), readAt: READ_AT, plan }).review

/** The sections of `review`'s automatic-choice records, made as the plan page makes them, through a new plan page memo (`PlanPageMemo.emptyWithReadAt`). */
const automaticChoiceSectionsOf = (
  review: AutomaticChoiceRecordRows.ReviewForRows
): AutomaticChoiceSections.Sections => {
  const planPageMemo = PlanPageMemo.emptyWithReadAt(review.readAt)
  return AutomaticChoiceSections.sectionsFromReview(
    planPageMemo,
    review,
    PlanPageMemo.referencedRecordsOf(planPageMemo, review.resolution)
  )
}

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
    recordWithCandidatesGraded(countingMinter(), {
      record: incomingRecordOf(observationWire(index), `Observation/same-${index}`),
      searchResult: ResourceMatch.ExactMatches({ resources: [stored] }),
      serverRecordUnderDerivedId: Option.none(),
    }),
    Suggestion.make(
      Option.some(RecordChoice.mergeTakingNoField(stored)),
      Suggestion.MatchCertain({ differences: [], identifiersAdded: [] })
    )
  )
}

/** A plan of `listedCount` new Observations, then `foldedCount` the same as stored ones. */
const observationPlanOf = (listedCount: number, foldedCount: number): ImportPlan.Type =>
  planOfEntries([
    ...Arr.makeBy(listedCount, newObservationOf),
    ...Arr.makeBy(foldedCount, (index) => storedObservationOf(listedCount + index)),
  ])

/** The identifier Tyra's Patient is keyed by in {@link referencedTyraPlanOf}. */
const TYRA_IDENTIFIER = { system: 'https://pharmacy.example/patient-id', value: 'tyra' }

/**
 * A plan of Tyra's Patient, then `referrers` new Observations, each naming
 * her by her identifier, so each is one of her referrers. Every record is
 * new, suggested to be saved as new.
 */
const referencedTyraPlanOf = (referrers: number): ImportPlan.Type =>
  planOfEntries([
    PlanEntry.make(
      RecordWithCandidates.nothingFound(
        incomingRecordOf(tyraWire({ identifier: [TYRA_IDENTIFIER] }), 'Patient/tyra')
      ),
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
    ),
    ...Arr.makeBy(referrers, (index) =>
      PlanEntry.make(
        RecordWithCandidates.nothingFound(
          incomingRecordOf(
            {
              ...observationWire(index),
              subject: { type: 'Patient', identifier: TYRA_IDENTIFIER },
            },
            `Observation/of-tyra-${index}`
          )
        ),
        Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
      )
    ),
  ])

/** The Observation rows of `review`, a review of Observations alone. */
const observationRowsOfReview = (review: Review): ResourceTypeRows.Type =>
  Option.getOrThrow(
    Arr.head(AutomaticChoiceSections.rowsByResourceTypeOf(automaticChoiceSectionsOf(review)))
  )

/** The Observation rows of `plan`, a plan of Observations alone, as its review starts. */
const observationRowsOf = (plan: ImportPlan.Type): ResourceTypeRows.Type =>
  observationRowsOfReview(reviewedPlanOf(plan))

/** Every automatic-choice row of `review`, section by section, listed then folded. */
const automaticChoiceRowsOf = (
  review: AutomaticChoiceRecordRows.ReviewForRows
): readonly AutomaticChoiceRecordRows.Row[] =>
  AutomaticChoiceSections.rowsByResourceTypeOf(automaticChoiceSectionsOf(review)).flatMap(
    ResourceTypeRows.everyRowOf
  )

export {
  automaticChoiceRowsOf,
  automaticChoiceSectionsOf,
  batchOf,
  countingMinter,
  emptyPickedFile,
  exactMatches,
  fileSetIdOf,
  fileSetRecordsOf,
  fuzzyMatches,
  incomingRecordOf,
  needingDecision,
  newObservationOf,
  observationPlanOf,
  observationRowsOf,
  observationRowsOfReview,
  planOfEntries,
  probableMatch,
  recordFoundBySearch,
  recordOfFileSetRecords,
  READ_AT,
  readUnderDefaultSettings,
  referencedTyraPlanOf,
  reviewedPlanOf,
  storedOf,
  suggestedPlanOf,
  tyraWire,
}
