import { MatchBasis, MatchGrade, ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { withForbiddenId, HumanNameAgreement } from '@wildflowerhealthio/fhir-r4/data-types'
import { localResourceId } from '@wildflowerhealthio/fhir-r4/identity'
import {
  FhirResourceSchema,
  type FhirResourceWithId,
  type LogicalReference,
  StoredResourceSchema,
  type FhirResourceWithoutId,
} from '@wildflowerhealthio/fhir-r4/resources'
import {
  type PickedFile,
  FileSetId,
  ProvisionalId,
} from '@wildflowerhealthio/importer-fundamentals'
import { onlyElement } from '@wildflowerhealthio/kitchen-sink'
import { Array as Arr, Either, FastCheck as fc, HashSet, Option, Schema } from 'effect'

import {
  RecordWithCandidates,
  RecordWithMatches,
  ContributionsMemo,
  DifferencesMemo,
  ExternalReferenceTargetCandidates,
  ExternalReferenceTargetMatches,
  FileSetRecord,
  type IncomingRecord,
  RecordKey,
  RecordKeyed,
} from '../domain/index.ts'
import * as ImportPlan from '../domain/plan/import-plan.ts'
import * as PlanEntry from '../domain/plan/plan-entry.ts'
import * as RecordChoice from '../domain/plan/record-choice.ts'
import * as Suggestion from '../domain/plan/suggestion.ts'
import { gradeCandidatesOfRecord } from '../planning/plan-batch/grade-candidates.ts'
import { groupFileSetRecords } from '../planning/plan-batch/group-file-set-records.ts'

/**
 * Builders for the import plan's tests, models and operations alike:
 * detached and server resources, the file-set records a file set brings, candidates,
 * a server's matches, and the sample import with its plan as suggested, built
 * from models alone.
 */

const SOURCE = 'https://source.example/id'
const OTHER_SOURCE = 'https://other.example/id'
const NAMES = 'https://pharmacy.example/practitioner-name'

/** The id the import derives for the record of `resourceType` keyed by `value` in {@link SOURCE}. */
const derivedId = (resourceType: string, value: string): string =>
  localResourceId(SOURCE, resourceType, value)

/** A detached resource of the wire `fields`, decoded. */
const detached = (fields: object): FhirResourceWithoutId =>
  Either.getOrThrow(Schema.decodeUnknownEither(withForbiddenId(FhirResourceSchema))(fields))

/** A stored resource of the wire `fields`, decoded. */
const stored = (fields: object): FhirResourceWithId =>
  Schema.decodeUnknownSync(StoredResourceSchema)(fields)

/** A picked file of `fileName`, its id its name. */
const pickedFile = (fileName: string): PickedFile.Type => ({
  id: fileName,
  fileName,
  bytes: new Uint8Array(),
  lastModified: Option.none(),
})

/** The id of the HAR file set of the one file `fileName`, which {@link fileSetRecordOf}'s file-set records name. */
const fileSetIdOf = (fileName: string): FileSetId.Type<'har'> =>
  FileSetId.make('har', [pickedFile(fileName)])

/**
 * The file-set record of `resource` the file `fileName` brings under
 * `batchScopedKey`, under the provisional id Place gives it
 * (`ProvisionalId.make`): a keyed record's derived from its key, a keyless
 * one's minted as `minted-<fileName>-<batchScopedKey>`.
 */
const fileSetRecordOf = (
  resource: FhirResourceWithoutId,
  batchScopedKey: string,
  fileName = 'a.har',
  overrides: Partial<FileSetRecord.Parts> = {}
): FileSetRecord.Type =>
  FileSetRecord.fromParts({
    fileSetId: fileSetIdOf(fileName),
    fileSetAsOf: Option.none(),
    batchScopedKey: `${fileName}/${batchScopedKey}`,
    designation: batchScopedKey,
    isImplied: false,
    resource,
    sourceUrl: Option.none(),
    provisionalId: ProvisionalId.make(resource, () => `minted-${fileName}-${batchScopedKey}`),
    ...overrides,
  })

/**
 * The key of a record with no key identifier or source URL that the importer
 * assigned `batchScopedKey`, for a record a test needs no file-set record of.
 */
const keyByBatchScopedKey = (batchScopedKey: string): RecordKey.Type =>
  RecordKey.make({
    resource: detached({ resourceType: 'Binary', contentType: 'text/plain' }),
    sourceUrl: Option.none(),
    batchScopedKey,
  })

/** The one incoming record `fileSetRecords` make, grouped as Group groups them (`groupFileSetRecords`). */
const incomingRecordOfFileSetRecords = (
  fileSetRecords: readonly FileSetRecord.Type[]
): IncomingRecord.Type =>
  Option.getOrThrow(onlyElement(groupFileSetRecords(fileSetRecords).records))

/**
 * The record of `recordWithCandidates` beside its matches, graded as planning
 * grades one record's (`gradeCandidatesOfRecord`), knowing
 * `serverPatientsMatchedToPatientOfRecord`: `None`, unless a test says
 * which.
 */
const recordWithMatches = (
  recordWithCandidates: RecordWithCandidates.Type,
  serverPatientsMatchedToPatientOfRecord: Option.Option<
    readonly ResourceMatch.Type[]
  > = Option.none()
): RecordWithMatches.Type =>
  RecordWithMatches.make(
    recordWithCandidates.record,
    gradeCandidatesOfRecord(recordWithCandidates, serverPatientsMatchedToPatientOfRecord)
  )

/** A search that found `resources` exactly, by identifier, in that order. */
const exactMatches = (
  ...resources: Arr.NonEmptyReadonlyArray<FhirResourceWithId>
): ResourceMatch.SearchResult => ResourceMatch.ExactMatches({ resources })

/** A basis a match found by name takes at `grade`: every name agreeing for `probable`, the family name only for `possible`. */
const nameBasisGraded = (grade: 'probable' | 'possible'): MatchBasis.Type =>
  MatchBasis.ByNameOnly({
    nameAgreement:
      grade === 'probable' ? HumanNameAgreement.FamilyAndGiven() : HumanNameAgreement.FamilyOnly(),
  })

/** A search that found each of `matches`, a resource and its grade, by name, in that order. */
const fuzzyMatches = (
  ...matches: Arr.NonEmptyReadonlyArray<readonly [FhirResourceWithId, 'probable' | 'possible']>
): ResourceMatch.SearchResult =>
  ResourceMatch.FuzzyMatches({
    matches: Arr.map(matches, ([resource, grade]) => ({
      resource,
      basis: nameBasisGraded(grade),
    })),
  })

/**
 * The server Patients matched to a patient the server holds no match of:
 * none. A server record that names another patient than a record of hers,
 * as written, is told apart from it.
 */
const PATIENT_MATCHED_TO_NONE: readonly ResourceMatch.Type[] = []

/** Tyra's Patient wire, keyed by `value` under `system`, with `fields` over it. */
const tyraWire = (value: string, fields: object = {}, system: string = SOURCE): object => ({
  resourceType: 'Patient',
  identifier: [{ system, value }],
  name: [{ family: 'Ashford', given: ['Tyra'] }],
  birthDate: '1990-01-02',
  ...fields,
})

/** Dr. Brown's Practitioner as a pharmacy names him: keyed by his printed name, which is his only name. */
const drBrownWire = {
  resourceType: 'Practitioner',
  identifier: [{ system: NAMES, value: 'Dr. Brown' }],
  name: [{ text: 'Dr. Brown' }],
}

/** A MedicationRequest keyed by `value`, for Tyra, naming its requester by `requester`'s first identifier. */
const prescriptionWire = (
  value: string,
  requester: { readonly system: string; readonly value: string }
): object => ({
  resourceType: 'MedicationRequest',
  identifier: [{ system: SOURCE, value }],
  status: 'active',
  intent: 'order',
  medicationCodeableConcept: { text: 'Metformin' },
  subject: { type: 'Patient', identifier: { system: SOURCE, value: 'tyra' } },
  requester: { type: 'Practitioner', identifier: requester, display: 'Dr. Brown' },
})

/** Tyra's Patient wire as the sample import's files hold her: keyed by `tyra` under {@link SOURCE}. */
const sampleTyraWire = tyraWire('tyra')

/** Tyra's prescription wire as the sample import's file holds it: keyed by `rx-1`, its requester Dr. Brown by his printed name. */
const samplePrescriptionWire = prescriptionWire('rx-1', {
  system: NAMES,
  value: 'Dr. Brown',
})

/** An A1c Observation keyed by `a1c-1` under {@link SOURCE}, with no subject. */
const observationWire = {
  resourceType: 'Observation',
  identifier: [{ system: SOURCE, value: 'a1c-1' }],
  status: 'final',
  code: { text: 'A1c' },
}

/** What Find candidates finds for an import's records, in their order, read without a server. */
type CandidatesBy = (
  records: readonly IncomingRecord.Type[]
) => readonly RecordWithCandidates.Type[]

/** What Find external reference targets gives for an import's external references, read without a server. */
type ExternalReferenceTargetsBy = (
  externalReferences: readonly LogicalReference.Type[]
) => ExternalReferenceTargetCandidates.Type

/** Find candidates with nothing found for any record. */
const nothingFoundFor: CandidatesBy = (records) => records.map(RecordWithCandidates.nothingFound)

/** Find external reference targets with nothing found for any external reference. */
const noExternalReferenceTargets: ExternalReferenceTargetsBy = (externalReferences) =>
  ExternalReferenceTargetCandidates.fromEntries(
    externalReferences.map((externalReference) => [externalReference, []])
  )

/**
 * Find candidates on a server holding `candidatesByKey`: each record under one of
 * their keys with its candidates and nothing under its derived id, every other
 * record nothing found.
 */
const serverHolding =
  (
    searchResultsByKey: readonly (readonly [RecordKey.Type, ResourceMatch.SearchResult])[]
  ): CandidatesBy =>
  (records) =>
    records.map((record) => ({
      record,
      searchResult: Arr.findFirst(searchResultsByKey, ([key]) =>
        RecordKeyed.sameKey(key, record)
      ).pipe(
        Option.match({
          onNone: () => ResourceMatch.NothingFound(),
          onSome: ([, searchResult]) => searchResult,
        })
      ),
      serverRecordUnderDerivedId: Option.none(),
    }))

/** Tyra's Patient from `a.har`, as the sample import's first file holds her. */
const tyraA: FileSetRecord.Type = fileSetRecordOf(detached(sampleTyraWire), 'tyra', 'a.har')
/** Tyra's record of `a.har` alone. */
const tyraRecord: IncomingRecord.Type = incomingRecordOfFileSetRecords([tyraA])
/** Tyra's Patient from `b.pdf`, which states her gender. */
const tyraB: FileSetRecord.Type = fileSetRecordOf(
  detached(tyraWire('tyra', { gender: 'female' })),
  'tyra',
  'b.pdf'
)
/** Tyra's prescription from `a.har`, its requester Dr. Brown by his printed name. */
const prescription: FileSetRecord.Type = fileSetRecordOf(
  detached(samplePrescriptionWire),
  'rx-1',
  'a.har'
)
/** The implied Dr. Brown the prescription names. */
const drBrown: FileSetRecord.Type = fileSetRecordOf(
  detached(drBrownWire),
  'rx-1#placeholder',
  'a.har',
  {
    isImplied: true,
  }
)

/** Tyra as the server holds her. */
const storedTyra = stored({ ...tyraWire('tyra'), id: 'p-1' })
/** A stored Dr. Brown, who matches the implied record by name. */
const storedBrown = stored({
  resourceType: 'Practitioner',
  id: 'pr-1',
  name: [{ family: 'Brown', given: ['Jonathan'] }],
})

/** The sample import's file-set records, in plan order: Tyra from two files, a prescription, and the implied Dr. Brown it names. */
const SAMPLE_FILE_SET_RECORDS: readonly FileSetRecord.Type[] = [tyraA, prescription, drBrown, tyraB]

/** Find candidates on what the server holds of the sample import: Tyra by identifier, Dr. Brown by name. */
const sampleServer = (): CandidatesBy =>
  serverHolding([
    [RecordKeyed.keyOf(tyraA), exactMatches(storedTyra)],
    [RecordKeyed.keyOf(drBrown), fuzzyMatches([storedBrown, 'probable'])],
  ])

/** The matches a record has, which a test says it has some of. */
const matchesHeldBy = ({
  matches,
}: Pick<RecordWithMatches.Type, 'matches'>): Arr.NonEmptyReadonlyArray<ResourceMatch.Type> => {
  if (!Arr.isNonEmptyReadonlyArray(matches)) throw new Error('The record has no match')
  return matches
}

/** What a merge into a record's certain match changes, as a test says it: nothing, unless it says what. */
type MergeChanges = Partial<
  Pick<
    Extract<Suggestion.Reason, { readonly _tag: 'MatchCertain' }>,
    'differences' | 'identifiersAdded'
  >
>

/**
 * The reason of a record that merges into its certain match, holding
 * `found`'s matches, and what the merge changes: nothing, unless a test
 * says what.
 */
const matchCertainOn = (
  found: Pick<RecordWithMatches.Type, 'matches'>,
  changes: MergeChanges = {}
): Suggestion.Reason =>
  Suggestion.MatchCertain({
    matches: matchesHeldBy(found),
    differences: changes.differences ?? [],
    identifiersAdded: changes.identifiersAdded ?? [],
  })

/** The reason of a record that has matches and none certain, holding `found`'s matches. */
const matchNotCertainOn = (found: Pick<RecordWithMatches.Type, 'matches'>): Suggestion.Reason =>
  Suggestion.MatchNotCertain({ matches: matchesHeldBy(found) })

/**
 * The reason a record with `found`'s matches is suggested for, as
 * `suggestRecord` tags it: its one certain match, which the merge changes
 * `changes` of, matches and no one certain, or no match.
 */
const reasonHoldingMatchesOf = (
  found: RecordWithMatches.Type,
  changes: MergeChanges = {}
): Suggestion.Reason => {
  if (!Arr.isNonEmptyReadonlyArray(found.matches)) return Suggestion.NoMatch()
  return Option.isSome(RecordWithMatches.certainMatchOf(found))
    ? matchCertainOn(found, changes)
    : matchNotCertainOn(found)
}

/**
 * Tyra's entry from `a.har`, left undecided: two server records carry her
 * identifier, so neither is her certain match.
 */
const undecidedTyraEntry = (): PlanEntry.Type => {
  const withMatches = recordWithMatches({
    record: tyraRecord,
    searchResult: exactMatches(storedTyraUnder('p-1'), storedTyraUnder('p-2')),
    serverRecordUnderDerivedId: Option.none(),
  })
  return PlanEntry.make(
    withMatches.record,
    Suggestion.make(Option.none(), matchNotCertainOn(withMatches))
  )
}

/** Each of `entries` as its record with its matches, which a differences memo is made from (`DifferencesMemo.make`). */
const recordsWithMatchesOf = (
  entries: readonly PlanEntry.Type[]
): readonly RecordWithMatches.Type[] =>
  entries.map((entry) => RecordWithMatches.make(entry.record, PlanEntry.matchesOf(entry)))

/**
 * The entry of the one record `fileSetRecords` make, suggested what
 * `suggest` gives for it beside the sample server's matches of it.
 */
const entryOf = (
  fileSetRecords: readonly FileSetRecord.Type[],
  suggest: (found: RecordWithMatches.Type) => Suggestion.Type
): PlanEntry.Type => {
  const [found] = sampleServer()(groupFileSetRecords(fileSetRecords).records)
  if (found === undefined) throw new Error('An entry needs a file-set record')
  const withMatches = recordWithMatches(found)
  return PlanEntry.make(withMatches.record, suggest(withMatches))
}

/**
 * The plan holding `entries`, one per record of `fileSetRecords` in plan
 * order, each as a test made it: the references between the records as
 * `planImport` finds them (`groupFileSetRecords`), the differences memo of
 * the entries' records and matches, and nothing matched to any external
 * reference.
 */
const planHolding = (
  fileSetRecords: readonly FileSetRecord.Type[],
  entries: readonly PlanEntry.Type[]
): ImportPlan.Type => {
  const { recordReferences } = groupFileSetRecords(fileSetRecords)
  return ImportPlan.make({
    entries,
    recordReferences,
    differencesMemo: DifferencesMemo.make(recordsWithMatchesOf(entries)),
    contributionsMemo: ContributionsMemo.make(),
    externalReferenceTargetMatches: ExternalReferenceTargetMatches.fromEntries(
      recordReferences.external.map((externalReference) => [externalReference, []])
    ),
  })
}

/**
 * The sample import's plan as `suggestPlan` suggests it, built from models
 * alone but for the references between its records (`groupFileSetRecords`):
 * Tyra merges into her server record taking her gender, the prescription is
 * new, and Dr. Brown, matched by name, is in Needs a decision
 * with his one match.
 */
const samplePlan = (): ImportPlan.Type => {
  const entries = [
    entryOf([tyraA, tyraB], (found) =>
      Suggestion.make(
        Option.some(
          RecordChoice.MergeIntoExistingRecord({
            existing: storedTyra,
            fieldsTaken: HashSet.make('gender'),
          })
        ),
        matchCertainOn(found)
      )
    ),
    entryOf([prescription], () =>
      Suggestion.make(Option.some(RecordChoice.SaveAsNewRecord()), Suggestion.NoMatch())
    ),
    entryOf([drBrown], (found) =>
      Suggestion.make(
        Option.some(
          RecordChoice.MergeIntoExistingRecord({
            existing: storedBrown,
            fieldsTaken: HashSet.empty(),
          })
        ),
        matchNotCertainOn(found)
      )
    ),
  ]
  const recordReferences = groupFileSetRecords(SAMPLE_FILE_SET_RECORDS).recordReferences
  return ImportPlan.make({
    entries,
    differencesMemo: DifferencesMemo.make(recordsWithMatchesOf(entries)),
    contributionsMemo: ContributionsMemo.make(),
    recordReferences,
    externalReferenceTargetMatches: ExternalReferenceTargetMatches.fromEntries(
      recordReferences.external.map((externalReference) => [externalReference, []])
    ),
  })
}

/** One stored Tyra carrying both sources' identifiers, so a record keyed in either is her. */
const sharedTyra = stored({
  ...tyraWire('tyra'),
  id: 'p-1',
  identifier: [
    { system: SOURCE, value: 'tyra' },
    { system: OTHER_SOURCE, value: 'tyra-at-other' },
  ],
})

/** Tyra from `a.har`, stating her phone: the earlier of two records into `sharedTyra`. */
const earlierIntoSharedTyra: FileSetRecord.Type = fileSetRecordOf(
  detached(tyraWire('tyra', { telecom: [{ system: 'phone', value: '555-0100' }] })),
  'tyra',
  'a.har'
)

/** Tyra from `b.pdf`, keyed in the other source and stating her gender: the later of two records into `sharedTyra`. */
const laterIntoSharedTyra: FileSetRecord.Type = fileSetRecordOf(
  detached(tyraWire('tyra-at-other', { gender: 'female' }, OTHER_SOURCE)),
  'tyra',
  'b.pdf'
)

/** Find candidates on a server holding `sharedTyra`, which each of the two records into it finds by identifier. */
const sharedTyraServer = (): CandidatesBy =>
  serverHolding([
    [RecordKeyed.keyOf(earlierIntoSharedTyra), exactMatches(sharedTyra)],
    [RecordKeyed.keyOf(laterIntoSharedTyra), exactMatches(sharedTyra)],
  ])

/** Tyra as the server holds her under `id`, so several server resources can match one incoming record. */
const storedTyraUnder = (id: string): FhirResourceWithId => ({ ...storedTyra, id })

/** Between one and `maxLength` values of `arbitrary`. */
const nonEmptyArrayOf = <A>(
  arbitrary: fc.Arbitrary<A>,
  maxLength: number
): fc.Arbitrary<Arr.NonEmptyReadonlyArray<A>> =>
  fc
    .tuple(arbitrary, fc.array(arbitrary, { maxLength: maxLength - 1 }))
    .map(([head, tail]) => Arr.prepend(tail, head))

/** A server Tyra under one of a few ids, so several can match one incoming record and one can be found twice. */
const storedTyraArbitrary: fc.Arbitrary<FhirResourceWithId> = fc
  .constantFrom('p-1', 'p-2', 'p-3')
  .map(storedTyraUnder)

/**
 * What a search of a few server Tyras finds: nothing, some exactly, or some
 * by name at any grade, best grade first. It includes shapes no one search
 * gives, such as one server resource found twice, so a property holds over
 * more than `findCandidates` yields.
 */
const tyraSearchResultArbitrary: fc.Arbitrary<ResourceMatch.SearchResult> = fc.oneof(
  fc.constant(ResourceMatch.NothingFound()),
  nonEmptyArrayOf(storedTyraArbitrary, 3).map((resources) =>
    ResourceMatch.ExactMatches({ resources })
  ),
  nonEmptyArrayOf(
    fc.record({
      resource: storedTyraArbitrary,
      basis: fc.constantFrom(
        MatchBasis.ByNameOnly({ nameAgreement: HumanNameAgreement.FamilyAndGiven() }),
        MatchBasis.ByNameOnly({ nameAgreement: HumanNameAgreement.FamilyOnly() }),
        MatchBasis.ByNameOnly({ nameAgreement: HumanNameAgreement.GivenOnly() })
      ),
    }),
    5
  ).map((matches) =>
    ResourceMatch.FuzzyMatches({
      matches: Arr.sortWith(matches, ResourceMatch.gradeOf, MatchGrade.bestFirst),
    })
  )
)

/**
 * Tyra's record from `a.har` with candidates: any search result of a few
 * server Tyras ({@link tyraSearchResultArbitrary}), and maybe a server Tyra
 * under her derived id, one the search found or another.
 */
const tyraWithCandidatesArbitrary: fc.Arbitrary<RecordWithCandidates.Type> = fc
  .record({
    searchResult: tyraSearchResultArbitrary,
    serverRecordUnderDerivedId: fc.option(fc.constantFrom('p-1', 'p-4').map(storedTyraUnder), {
      nil: undefined,
    }),
  })
  .map(({ searchResult, serverRecordUnderDerivedId }) => ({
    record: tyraRecord,
    searchResult,
    serverRecordUnderDerivedId: Option.fromNullable(serverRecordUnderDerivedId),
  }))

/** A reviewer's step: a choice for the entry at `index`, or a reset of it by `null`. */
interface ReviewerStep {
  readonly index: number
  readonly choice: RecordChoice.Type | null
}

/** A reviewer's step over the sample plan's three entries. */
const reviewerStepArbitrary: fc.Arbitrary<ReviewerStep> = fc.record({
  index: fc.nat({ max: 2 }),
  choice: fc.option(
    fc.constantFrom(
      RecordChoice.SaveAsNewRecord(),
      RecordChoice.DontAdd(),
      RecordChoice.MergeIntoExistingRecord({ existing: storedTyra, fieldsTaken: HashSet.empty() }),
      RecordChoice.MergeIntoExistingRecord({
        existing: storedTyra,
        fieldsTaken: HashSet.make('gender'),
      })
    ),
    { nil: null }
  ),
})

/** `plan` after one reviewer's step: a choice for the entry at its index, or a reset of it. */
const afterStep = (plan: ImportPlan.Type, { index, choice }: ReviewerStep): ImportPlan.Type => {
  const keys = plan.entries.slice(index, index + 1).map(RecordKeyed.keyOf)
  return choice === null ? ImportPlan.reset(plan, keys) : ImportPlan.choose(plan, keys, choice)
}

/** `plan` after the reviewer's `steps`, each choosing for or resetting one entry ({@link afterStep}). */
const afterSteps = (plan: ImportPlan.Type, steps: readonly ReviewerStep[]): ImportPlan.Type =>
  steps.reduce(afterStep, plan)

export {
  afterSteps,
  derivedId,
  detached,
  drBrown,
  drBrownWire,
  earlierIntoSharedTyra,
  recordsWithMatchesOf,
  entryOf,
  matchCertainOn,
  matchNotCertainOn,
  nameBasisGraded,
  reasonHoldingMatchesOf,
  undecidedTyraEntry,
  exactMatches,
  fileSetIdOf,
  fileSetRecordOf,
  fuzzyMatches,
  incomingRecordOfFileSetRecords,
  keyByBatchScopedKey,
  laterIntoSharedTyra,
  NAMES,
  noExternalReferenceTargets,
  nothingFoundFor,
  observationWire,
  OTHER_SOURCE,
  PATIENT_MATCHED_TO_NONE,
  planHolding,
  recordWithMatches,
  prescription,
  prescriptionWire,
  reviewerStepArbitrary,
  SAMPLE_FILE_SET_RECORDS,
  samplePlan,
  samplePrescriptionWire,
  sampleServer,
  sampleTyraWire,
  serverHolding,
  sharedTyra,
  sharedTyraServer,
  SOURCE,
  stored,
  storedBrown,
  storedTyra,
  storedTyraUnder,
  tyraA,
  tyraRecord,
  tyraWire,
  tyraWithCandidatesArbitrary,
}
export type { CandidatesBy, ExternalReferenceTargetsBy }
