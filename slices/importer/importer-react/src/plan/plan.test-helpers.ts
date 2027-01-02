// oxlint-disable import/max-dependencies -- builds records, plans, answers and reviews from importer-core's models and its test builders
import type { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
import { ResourceMatch, MatchBasis } from '@wildflowerhealthio/fhir-r4/clients'
/**
 * Builders for the import plan page's tests: incoming records, stored
 * resources and plan entries, built from `importer-core`'s own models.
 *
 * @packageDocumentation
 */
import { HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  type FhirResource,
  FhirResourceSchema,
  type FhirResourceWithId,
  StoredResourceSchema,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  type RecordWithMatches,
  ImportPlan,
  type BatchAsRead,
  FileSet,
  FileSetRecord,
  type IncomingRecord,
  PlanEntry,
  RecordChoice,
  RecordKeyed,
  RecordWithCandidates,
  Suggestion,
} from '@wildflowerhealthio/importer-core/domain'
import {
  type FormatKind,
  formatRegistry,
  type FormatSettings,
} from '@wildflowerhealthio/importer-core/formats'
import {
  answerSamePersonQuestion,
  type Review,
  ReviewMachine,
} from '@wildflowerhealthio/importer-core/review'
import {
  incomingRecordOfFileSetRecords,
  reasonHoldingMatchesOf,
  planAsSuggestedOf,
  planHolding,
  planOf,
  recordWithMatches,
} from '@wildflowerhealthio/importer-core/testing'
import {
  type FileSetNote,
  type PickedFile,
  FileSetId,
  DecodedResource,
  sha256Base64,
} from '@wildflowerhealthio/importer-fundamentals'
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, DateTime, Effect, Option, Schema } from 'effect'

import type * as AutomaticChoiceRecordRows from './automatic-choice-records/automatic-choice-record-row/automatic-choice-record-rows.ts'
import * as AutomaticChoiceSections from './automatic-choice-records/automatic-choice-sections.ts'
import * as ResourceTypeRows from './automatic-choice-records/resource-type-group/resource-type-rows.ts'
import { recordKeyText } from './manual-inspection-record-card-ids.ts'
import * as PlanPageMemo from './plan-page-memo.ts'

/**
 * The file-set records each record these builders made was made of, which a
 * record does not hold.
 *
 * @remarks
 * One of the two mutable values of the module, written only by
 * {@link recordOfFileSetRecords}, {@link suggestedPlanOf} and {@link askedPlanOf}.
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

/** The one record the file `fileName` brings, a file-set record of the resource of the wire `fields`, designated `designation`, under `provisionalId`: an id minted for it unless given. */
const incomingRecordOf = (
  fields: object,
  designation: string,
  fileName = 'a.har',
  provisionalId: FileSetRecord.Type['provisionalId'] = {
    _tag: 'Minted',
    id: `minted/${fileName}/${designation}`,
  }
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
    sourceRecordId: DecodedResource.firstIdentifierOf(resource),
    provisionalId,
  })
  return recordOfFileSetRecords([fileSetRecord])
}

/** A stored resource of the wire `fields`, decoded. */
const storedOf = (fields: object): FhirResourceWithId =>
  Schema.decodeUnknownSync(StoredResourceSchema)(fields)

/** A search that found `resources` exactly, by identifier. */
const exactMatches = (
  ...resources: Arr.NonEmptyReadonlyArray<FhirResourceWithId>
): ResourceMatch.SearchResult =>
  ResourceMatch.ExactMatches({ candidatesCarryingIdentifier: resources })

/** A search that found `matches` by name. */
const fuzzyMatches = (
  ...matches: Arr.NonEmptyReadonlyArray<ResourceMatch.Type>
): ResourceMatch.SearchResult => ResourceMatch.FuzzyMatches({ matchesByNameOnly: matches })

/** `resource` as a `probable` fuzzy match, found by name. */
const probableMatch = (resource: FhirResourceWithId): ResourceMatch.Type => ({
  resource,
  basis: MatchBasis.ByNameOnly({
    nameAgreement: HumanNameAgreement.FamilyAndGiven(),
  }),
})

/**
 * `record` beside the matches of what its search found, `searchResult`, with
 * nothing under its derived id, graded.
 */
const recordFoundBySearch = (
  record: IncomingRecord.Type,
  searchResult: ResourceMatch.SearchResult
): RecordWithMatches.Type =>
  recordWithMatches({
    record,
    searchResult,
    serverRecordUnderDerivedId: Option.none(),
  })

/**
 * `record` as it needs a decision: matched by name to `fuzzyMatchesFound`, and
 * suggested `suggested` (`None` to leave it undecided).
 */
const needingDecision = (
  record: IncomingRecord.Type,
  fuzzyMatchesFound: Arr.NonEmptyReadonlyArray<ResourceMatch.Type>,
  suggested: Option.Option<RecordChoice.Type> = Option.none()
): PlanEntry.Type => {
  const found = recordWithMatches({
    record: record,
    searchResult: fuzzyMatches(...fuzzyMatchesFound),
    serverRecordUnderDerivedId: Option.none(),
  })
  return PlanEntry.make(found.record, Suggestion.make(suggested, reasonHoldingMatchesOf(found)))
}

/** Tyra Banks's Patient wire, born 1990-01-02, with `fields` over it. */
const tyraWire = (fields: object = {}): object => ({
  resourceType: 'Patient',
  name: [{ family: 'Banks', given: ['Tyra'] }],
  birthDate: '1990-01-02',
  ...fields,
})

/**
 * Tyra Banks's Patient as the file `fileName` brings it, with `fields` over
 * her wire, matched to nothing and suggested to be saved as new. Two files'
 * Tyras are two records: each is keyed within its own file.
 */
const tyraFrom = (fileName: string, fields: object = {}): PlanEntry.Type =>
  PlanEntry.make(
    incomingRecordOf(tyraWire(fields), 'Tyra Banks', fileName),
    Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
  )

/**
 * Tyra Banks's Patient as the file `fileName` brings it, the one record
 * `stored` carries the identifier of, suggested to link to it: a record
 * with an identity match on the server that may be its own.
 */
const tyraMatchedByIdentifier = (fileName: string, stored: FhirResourceWithId): PlanEntry.Type => {
  const found = recordWithMatches({
    record: incomingRecordOf(tyraWire(), 'Tyra Banks', fileName),
    searchResult: exactMatches(stored),
    serverRecordUnderDerivedId: Option.none(),
  })
  return PlanEntry.make(
    found.record,
    Suggestion.make(
      Option.some(RecordChoice.mergeTakingNoField(stored)),
      reasonHoldingMatchesOf(found)
    )
  )
}

/** Tyra as the server stores her. */
const STORED_TYRA = storedOf({ ...tyraWire(), id: 's-1' })

/**
 * `plan` with its first same-person question answered and the answer
 * confirmed: the records of `onePerson` are one person, their combined record edited to
 * `editOfCombined` when given.
 *
 * @throws When it asks nothing, or not about `onePerson`.
 */
const answeredPlanOf = (
  plan: ImportPlan.Type,
  onePerson: readonly RecordKeyed.Type[],
  editOfCombined: Option.Option<FhirResource> = Option.none()
): ImportPlan.Type =>
  Option.getOrThrow(
    Arr.head(plan.samePersonQuestions).pipe(
      Option.flatMap(({ question }) => Arr.head(question.recordKeys)),
      Option.flatMap((key) =>
        answerSamePersonQuestion(plan, key, {
          onePerson: onePerson.map(RecordKeyed.keyOf),
          editOfCombined,
        }).pipe(Option.map((answered) => ImportPlan.withSamePersonAnswerConfirmed(answered, key)))
      )
    )
  )

/**
 * Two imported Tyras said to be one: `b.har`'s, `merged`, combined into
 * `a.har`'s, `kept`, each as `plan`, the answered plan, holds it. `asked` is
 * the plan as suggested, its answer as presumed and not confirmed.
 */
const combinedPairOf = (): {
  readonly kept: PlanEntry.Type
  readonly merged: PlanEntry.Type
  readonly plan: ImportPlan.Type
  readonly asked: ImportPlan.Type
} => {
  const [fromA, fromB] = ['a.har', 'b.har'].map((fileName) =>
    incomingRecordOf(tyraWire(), 'Tyra Banks', fileName)
  )
  if (fromA === undefined || fromB === undefined) throw new Error('Two records expected')
  const asked = askedPlanOf([fromA, fromB])
  const plan = answeredPlanOf(asked, [fromA, fromB])
  return { kept: entryIn(plan, fromA), merged: entryIn(plan, fromB), plan, asked }
}

/** The entry `plan` holds for the record of `record`, as its choices stand. */
const entryIn = (plan: ImportPlan.Type, record: RecordKeyed.Type): PlanEntry.Type =>
  Option.getOrThrow(ImportPlan.get(plan, RecordKeyed.keyOf(record)))

/** When the tests' plans are read: the instant a person's name in use is judged at, in the reader's time zone, which the page dates an instant in. */
const READ_AT = DateTime.unsafeMakeZoned('2026-11-27T12:00:00Z', { timeZone: 'America/Toronto' })

/**
 * The plan of `entries`, in plan order, beside the references between their
 * records, nothing found for any external reference.
 *
 * @remarks
 * Built from the file-set records the entries' records were made of, the
 * references between them as `planImport` finds them, holding `entries`
 * themselves, each with the matches and the suggestion a test gave it
 * (`importer-core/testing`'s `planHolding`).
 */
const planOfEntries = (entries: readonly PlanEntry.Type[]): ImportPlan.Type =>
  planHolding(fileSetRecordsOf(entries.map(({ record }) => record)), entries)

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

/** The plan of `records`, none of which the server holds, as planning suggests it with its same-person questions (`importer-core/testing`'s `planAsSuggestedOf`). */
const askedPlanOf = (records: readonly IncomingRecord.Type[]): ImportPlan.Type => {
  const recordByKey = new Map(
    records.map((record) => [recordKeyText(RecordKeyed.keyOf(record)), record])
  )
  return planAsSuggestedOf(fileSetRecordsOf(records), (made) =>
    made.map((record) => {
      const asMade = Option.getOrThrow(
        Option.fromNullable(recordByKey.get(recordKeyText(RecordKeyed.keyOf(record))))
      )
      fileSetRecordsByRecord.set(record, fileSetRecordsOf([asMade]))
      return RecordWithCandidates.nothingFound(record)
    })
  )
}

/** Each format's default settings, by tag, as the registry states them. */
const DEFAULT_SETTINGS: {
  readonly [K in FormatKind]: { readonly defaultSettings: FormatSettings[K] }
} = formatRegistry

/**
 * The file set of `format` and `pickedFiles` read under its format's default
 * settings, bringing `records`, noting `notes` and answering
 * `answeredDecodeDiagnosticQuestions`, nothing unless given.
 */
const readUnderDefaultSettings = <K extends FormatKind>(
  { format, pickedFiles }: FileSetFiles<K>,
  records: readonly FileSetRecord.Type[],
  notes: readonly FileSetNote.Type[] = [],
  answeredDecodeDiagnosticQuestions: readonly DecodeDiagnosticQuestion.Answered[] = []
): FileSet.Of<K> =>
  FileSet.read({
    format,
    pickedFiles,
    settings: DEFAULT_SETTINGS[format].defaultSettings,
    records,
    notes,
    answeredDecodeDiagnosticQuestions,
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
    incomingRecordOf(observationWire(index), `Observation/new-${index}`),
    Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
  )

/** The `index`th Observation, the same as the stored one carrying its identifier, suggested to link to it, so folded. */
const storedObservationOf = (index: number): PlanEntry.Type => {
  const stored = storedOf({ ...observationWire(index), id: `s-${index}` })
  const found = recordWithMatches({
    record: incomingRecordOf(observationWire(index), `Observation/same-${index}`),
    searchResult: ResourceMatch.ExactMatches({ candidatesCarryingIdentifier: [stored] }),
    serverRecordUnderDerivedId: Option.none(),
  })
  return PlanEntry.make(
    found.record,
    Suggestion.make(
      Option.some(RecordChoice.mergeTakingNoField(stored)),
      reasonHoldingMatchesOf(found)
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
      incomingRecordOf(tyraWire({ identifier: [TYRA_IDENTIFIER] }), 'Patient/tyra'),
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
    ),
    ...Arr.makeBy(referrers, (index) =>
      PlanEntry.make(
        incomingRecordOf(
          {
            ...observationWire(index),
            subject: { type: 'Patient', identifier: TYRA_IDENTIFIER },
          },
          `Observation/of-tyra-${index}`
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
  answeredPlanOf,
  askedPlanOf,
  automaticChoiceRowsOf,
  automaticChoiceSectionsOf,
  batchOf,
  emptyPickedFile,
  entryIn,
  combinedPairOf,
  STORED_TYRA,
  tyraFrom,
  tyraMatchedByIdentifier,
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
