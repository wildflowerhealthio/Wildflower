import { DecodeDiagnosticQuestion } from '@wildflowerhealthio/decode-diagnostics'
/**
 * The content decode diagnostic questions, about a file set's finished FHIR
 * resources, answered the same way whichever format decoded them.
 *
 * @remarks
 * The content layer. A format's own questions are about its files and
 * are answered from what its decode still holds; these are about the
 * resources any decode gives back, so one `answerOf` each serves every
 * format and a new format gets them without writing any.
 * `DecodeFunction.make` answers them for every file set.
 *
 * Two kinds:
 *
 * - **FHIR's own invariants**, the few that an importer here can break.
 *   Nothing between a decode and the write tests them: the `fhir-r4`
 *   schemas hold a choice element to one slot and nothing else. Each is a
 *   predicate in `fhir-r4` beside its data type or resource
 *   (`Period.isInOrder`, `Quantity.hasSystem`); this file asks whether
 *   each resource passes it.
 * - **What the import plan depends on** that FHIR does not require: a
 *   record names its patient, a fill names a prescription that is in the
 *   files.
 *
 * Each is about one file set. The files of a batch need not agree with one
 * another, so nothing is asked of a batch.
 *
 * @packageDocumentation
 */
import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { Duration, Period, Quantity, SimpleQuantity } from '@wildflowerhealthio/fhir-r4/data-types'
import {
  ContainedField,
  type FhirResourceWithoutId,
  isOfResourceType,
  LogicalReference,
  MedicationDispense,
  MedicationRequest,
  Observation,
  ObservationReferenceRange,
  PatientSubject,
  ResourceReferences,
  ResourceWalk,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, DateTime, Match, Option, Predicate } from 'effect'

import * as DecodedFileSet from './decoded-file-set.ts'
import * as DecodedRecord from './decoded-record.ts'

/**
 * What a content question reads of a record: its file-set-scoped key, its
 * resource, the URL its source served it at and the id its source keeps it
 * under, if any.
 */
type ReadRecord = Pick<
  DecodedRecord.Type,
  'fileSetScopedKey' | 'resource' | 'sourceUrl' | 'sourceRecordId'
>

/** A content question: answered from a file set's records, as its decode gave them. */
type ContentQuestion = DecodeDiagnosticQuestion.Answerable<readonly ReadRecord[]>

/** A content question that reads the records' resources alone. */
type ResourceQuestion = DecodeDiagnosticQuestion.Answerable<readonly FhirResourceWithoutId[]>

const resourcesOf = (records: readonly ReadRecord[]): readonly FhirResourceWithoutId[] =>
  records.map(({ resource }) => resource)

/** `question`, answered from records by their resources. */
const askedOfRecords = (question: ResourceQuestion): ContentQuestion => ({
  ...question,
  answerOf: (records) => question.answerOf(resourcesOf(records)),
})

/** A resource of the type `TResourceType`. */
type OfType<TResourceType extends FhirResourceWithoutId['resourceType']> = Extract<
  FhirResourceWithoutId,
  { readonly resourceType: TResourceType }
>

const isMedicationDispense = isOfResourceType('MedicationDispense')

const isMedicationRequest = isOfResourceType('MedicationRequest')

const isObservation = isOfResourceType('Observation')

const isPatient = isOfResourceType('Patient')

const isPractitioner = isOfResourceType('Practitioner')

/** A decoded quantity of any kind: a `SimpleQuantity` has no `comparator`. */
type AnyQuantity = Quantity.Type | SimpleQuantity.Type

const quantitiesOf: (resource: FhirResourceWithoutId) => readonly AnyQuantity[] =
  ResourceWalk.valuesOf(Predicate.or(Quantity.is, SimpleQuantity.is))

/** The durations the prescriptions among `resources` state, by a value or a code. */
const prescriptionDurationsOf = (
  resources: readonly FhirResourceWithoutId[]
): readonly Duration.Type[] =>
  resources
    .filter(isMedicationRequest)
    .flatMap(MedicationRequest.durationsOf)
    .filter(({ value, code }) => value !== null || code !== null)

/**
 * The quantities of `resources` with a code, but for the prescriptions'
 * durations ({@link prescriptionDurationsOf}), which have a rule of their own.
 */
const codedQuantitiesOf = (resources: readonly FhirResourceWithoutId[]): readonly AnyQuantity[] => {
  const durations: ReadonlySet<object> = new Set(prescriptionDurationsOf(resources))
  return resources
    .flatMap(quantitiesOf)
    .filter((quantity) => quantity.code !== null && !durations.has(quantity))
}

/** Whether a prescription or fill names its medication. */
const namesMedication = (
  resource: OfType<'MedicationDispense'> | OfType<'MedicationRequest'>
): boolean =>
  isMedicationDispense(resource)
    ? MedicationDispense.namesMedication(resource)
    : MedicationRequest.namesMedication(resource)

/** Every reference range `observation` states, its own and its components', which `obs-3` is asked of alike. */
const referenceRangesOf = ({
  referenceRange,
  component,
}: OfType<'Observation'>): readonly ObservationReferenceRange.Type[] => [
  ...referenceRange,
  ...component.flatMap(({ referenceRange: ofComponent }) => ofComponent),
]

/** Whether `observation` keeps R4's `obs-3` and `obs-6`. */
const isWellFormedResult = (observation: OfType<'Observation'>): boolean =>
  referenceRangesOf(observation).every(ObservationReferenceRange.hasLowHighOrText) &&
  !Observation.hasValueBesideDataAbsentReason(observation)

/** FHIR invariants an importer here can break. */
const ofFhirInvariants: readonly ResourceQuestion[] = [
  // `per-1`. Shoppers builds a validity period from two dates it never compares.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'content/periods-start-before-they-end',
      asks: 'Does each period with a start and an end start on or before its end?',
      tells: 'Any other is written as it is; a strict server would refuse it.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote: 'Some records have a date range that ends before it starts.',
      },
    }),
    (resources) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        resources.flatMap(ResourceWalk.valuesOf(Period.is)).filter(Period.isBounded),
        Period.isInOrder
      )
  ),
  // `mdd-1`. Rexall passes both times through.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'content/fills-are-prepared-before-handed-over',
      asks: 'Was each fill with both times prepared before it was handed over?',
      tells: 'Where not, one of the two times means something else, such as an estimated pick-up.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    }),
    (resources) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        resources.filter(isMedicationDispense).filter(MedicationDispense.isTimedBothWays),
        MedicationDispense.isPreparedBeforeHandedOver
      )
  ),
  // `dom-3`. Rexall leaves a contained Medication unreferenced when the reference names another target.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'content/contained-resources-are-referenced',
      asks: 'Is each contained resource referenced from elsewhere in its container, or does it refer to its container?',
      tells: 'Any other is a contained medication that nothing reads.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    }),
    (resources) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        resources.flatMap(ContainedField.collect),
        ContainedField.isTiedToContainer
      )
  ),
  // `qty-3` and `drt-1`. Rexall stamps a day unit only on a bare duration.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'content/quantity-codes-have-a-system',
      asks: 'Does each quantity with a code name its system, and each duration have a value in a unit of time?',
      tells: 'Any other is a supply or dose in a unit nothing can compute with.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    }),
    (resources) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        [
          ...codedQuantitiesOf(resources).map(Quantity.hasSystem),
          ...prescriptionDurationsOf(resources).map(Duration.isInUnitOfTime),
        ],
        (keepsItsRule) => keepsItsRule
      )
  ),
  // R4 requires `medication[x]`; the schema does not, and Shoppers omits it with no name and no DIN.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'content/prescriptions-and-fills-name-a-medication',
      asks: 'Does each prescription and fill name its medication?',
      tells: 'Any other is a record FHIR calls invalid, whose row has no title.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote: 'Some prescriptions or fills do not say what the medication is.',
      },
    }),
    (resources) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        resources.filter(
          (resource) => isMedicationDispense(resource) || isMedicationRequest(resource)
        ),
        namesMedication
      )
  ),
  // `obs-3`, `obs-6`. Only a FHIR server’s own resources can break these.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'content/results-are-well-formed',
      asks: 'Is each result free of an empty reference range, and of a value beside a reason for having none?',
      tells: 'Any other is FHIR from the captured server that a strict server would refuse.',
      expecting: { only: [DecodeDiagnosticQuestion.YES] },
    }),
    (resources) =>
      DecodeDiagnosticQuestion.countYesOrNo(resources.filter(isObservation), isWellFormedResult)
  ),
]

/** The earliest year a plausible date can be in. */
const EARLIEST_PLAUSIBLE_YEAR = 1900

/** The year of each date and time `resource` holds, in UTC. */
const yearsOfDateTimes = (resource: FhirResourceWithoutId): readonly number[] =>
  ResourceWalk.valuesOf(DateTime.isDateTime)(resource).map(DateTime.getPartUtc('year'))

/**
 * The year `resource` states its patient or practitioner was born in: a
 * birth date decodes to the text the file wrote, so {@link yearsOfDateTimes}
 * does not see it.
 */
const birthYearsOf = (resource: FhirResourceWithoutId): readonly number[] =>
  (isPatient(resource) || isPractitioner(resource)) && resource.birthDate !== null
    ? [Number(resource.birthDate.slice(0, 4))]
    : []

/** Whether `reference`'s literal names a resource its holder contains (`#<id>`). */
const isContainedLiteral = ({ reference }: IdentifierAndReference.ReferenceType): boolean =>
  reference?.startsWith('#') ?? false

/** The element a resource holds the resources it contains in, whose keys the file wrote. */
const CONTAINED_PATH = 'contained'

/**
 * `ResourceReferences.collect`'s path as an element path, array positions
 * left out: `performer[0].actor` of a fill is `MedicationDispense.performer.actor`.
 */
const elementPathOf = (resourceType: string, path: string): string =>
  `${resourceType}.${path.replaceAll(/\[\d+\]/g, '')}`

/**
 * Whether a literal is the URL one of `records` was served at
 * (`DecodedRecord.Type`'s `sourceUrl`), by which the import plan links the
 * two.
 */
const isSourceUrlOfOneOf = (records: readonly ReadRecord[]): ((literal: string) => boolean) => {
  const sourceUrls = new Set(
    Arr.getSomes(records.map(({ sourceUrl }) => sourceUrl)).map(({ href }) => href)
  )
  return (literal) => {
    const url = URL.parse(literal)
    return url !== null && sourceUrls.has(url.href)
  }
}

/** Whether `reference` names a record at all, by a literal or an identifier, and not by a `display` alone. */
const namesARecord = ({ reference, identifier }: IdentifierAndReference.ReferenceType): boolean =>
  reference !== null || (identifier !== null && identifier.value !== null)

/** Whether a literal names one of `records` by its file-set-scoped key (`DecodedRecord.literalTo`). */
const isFileSetScopedLiteralOfOneOf = (
  records: readonly ReadRecord[]
): ((literal: string) => boolean) => {
  const literals = new Set(
    records.map(({ fileSetScopedKey }) => DecodedRecord.literalTo(fileSetScopedKey))
  )
  return (literal) => literals.has(literal)
}

/**
 * Whether a reference names one of `records`: by a record's source URL
 * ({@link isSourceUrlOfOneOf}) or file-set-scoped key
 * ({@link isFileSetScopedLiteralOfOneOf}), or by a logical reference to a record they
 * hold (`DecodedFileSet.heldLogicalReferencesOf`, the rule Place adds
 * implied records by). An identifier with no `type` or no `system`, as
 * Shoppers writes a prescription's prior one, names none of them, since the
 * import links nothing by it.
 */
const namesRecordIn = (
  records: readonly ReadRecord[]
): ((reference: IdentifierAndReference.ReferenceType) => boolean) => {
  const held = DecodedFileSet.heldLogicalReferencesOf(resourcesOf(records))
  const isSourceUrl = isSourceUrlOfOneOf(records)
  const isFileSetScopedLiteral = isFileSetScopedLiteralOfOneOf(records)
  return (reference) =>
    Option.match(LogicalReference.tryFromReference(reference), {
      onSome: (logicalReference) => held.has(LogicalReference.key(logicalReference)),
      onNone: () =>
        reference.reference !== null &&
        (isSourceUrl(reference.reference) || isFileSetScopedLiteral(reference.reference)),
    })
}

/** The word a reference that names a record of the files is counted under. */
const IN_THE_FILES = 'in the files'

/**
 * The word each reference in `records` that names a record is counted
 * under: {@link IN_THE_FILES} when it names one of them, else the path of
 * the element holding it. A reference to a resource its holder contains and
 * one that names nothing, such as a `display` alone, are left out, and so is
 * a reference under `contained`, whose keys the file wrote.
 */
const referenceWordsOf = (records: readonly ReadRecord[]): readonly string[] => {
  const isInTheFiles = namesRecordIn(records)
  return records.flatMap(({ resource }) =>
    ResourceReferences.collect(resource)
      .filter(({ path }) => !path.startsWith(CONTAINED_PATH))
      .filter(({ reference }) => namesARecord(reference) && !isContainedLiteral(reference))
      .map(({ path, reference }) =>
        isInTheFiles(reference) ? IN_THE_FILES : elementPathOf(resource.resourceType, path)
      )
  )
}

/**
 * How many patients a file set's `Patient` records are of, as a word:
 * `none`, `one` or `several`. Records with one source record id are one
 * patient, read twice; each with none is a patient of its own. A patient
 * that other records name and no `Patient` record describes is not counted.
 */
const patientCountWordOf = (records: readonly ReadRecord[]): string => {
  const patients = records.filter(({ resource }) => resource.resourceType === 'Patient')
  const sourceRecordIds = Arr.getSomes(patients.map(({ sourceRecordId }) => sourceRecordId))
  const patientsWithoutSourceRecordId = patients.length - sourceRecordIds.length
  const distinctPatients =
    new Set(sourceRecordIds.map(({ system, value }) => `${system.href}|${value}`)).size +
    patientsWithoutSourceRecordId
  return Match.value(distinctPatients).pipe(
    Match.when(0, () => 'none'),
    Match.when(1, () => 'one'),
    Match.orElse(() => 'several')
  )
}

/** What the import plan depends on, of the resources alone. */
const ofPlanDependencies: readonly ResourceQuestion[] = [
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'content/date-times-are-plausible',
      asks: 'Is each date and time, and each birth date, in 1900 or later?',
      tells:
        'One before 1900 was read in the wrong format or field, such as an empty date read as zero.',
      expecting: {
        only: [DecodeDiagnosticQuestion.YES],
        reviewerNote: 'Some records have a date before 1900.',
      },
    }),
    (resources) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        resources.flatMap((resource) => [...yearsOfDateTimes(resource), ...birthYearsOf(resource)]),
        (year) => year >= EARLIEST_PLAUSIBLE_YEAR
      )
  ),
  // `PatientSubject.isMissing`; the plan already asks the reviewer about each such record.
  DecodeDiagnosticQuestion.answerable(
    DecodeDiagnosticQuestion.make({
      id: 'content/clinical-records-naming-a-patient',
      asks: 'Does each record of a type that is about one patient name one?',
      tells: 'How many records the plan must ask the reviewer about.',
    }),
    (resources) =>
      DecodeDiagnosticQuestion.countYesOrNo(
        resources
          .map(PatientSubject.of)
          .filter((patientSubject) => patientSubject._tag !== 'NotAboutOnePatient'),
        (patientSubject) => !PatientSubject.isMissing(patientSubject)
      )
  ),
]

const patientsInAFileSet: ContentQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'content/patients-in-a-file-set',
    asks: 'How many patients have a Patient record in the group of files: none, one or several?',
    tells: 'Whether a capture of a family account or a caregiver’s session is common.',
  }),
  (records) => DecodeDiagnosticQuestion.countByWord([records], patientCountWordOf)
)

// An implied record is a reference’s target that no file holds. References under
// `contained` are not walked: its keys are JSON the file wrote, not element names.
const referencesToAbsentRecords: ContentQuestion = DecodeDiagnosticQuestion.answerable(
  DecodeDiagnosticQuestion.make({
    id: 'content/references-to-absent-records',
    asks: 'Does each reference name a record in the files, and if not, which element holds it?',
    tells:
      'Which links a format’s files cannot make: fill to prescription, prescription to the one before it.',
  }),
  (records) => DecodeDiagnosticQuestion.countByWord(referenceWordsOf(records), (word) => word)
)

/** Every content question: the FHIR invariants, then what the import plan depends on. */
const questions: readonly ContentQuestion[] = [
  ...[...ofFhirInvariants, ...ofPlanDependencies].map(askedOfRecords),
  patientsInAFileSet,
  referencesToAbsentRecords,
]

export { questions }
export type { ContentQuestion }
