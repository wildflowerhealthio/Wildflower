import { Array as Arr, Option, pipe, Record as Rec } from 'effect'

import * as SearchParameter from '../entities/search-parameter.ts'

/**
 * Which search parameters each resource type has: the one table an app's
 * adoption adds a row to.
 *
 * @remarks
 * Each parameter reads the elements its R4 definition's expression names, as
 * far as the kinds here can read them (R4 § searchparameter-registry.html).
 *
 * @packageDocumentation
 */

/** The parameters every type has: `_id` and `_lastUpdated`. */
const OF_EVERY_TYPE: readonly SearchParameter.Type[] = [
  SearchParameter.token('_id', ['id']),
  SearchParameter.date('_lastUpdated', ['meta.lastUpdated']),
]

const BASED_ON = SearchParameter.reference('based-on', ['basedOn'], null)
const CATEGORY = SearchParameter.token('category', ['category'])
const CODE = SearchParameter.token('code', ['code'])
const IDENTIFIER = SearchParameter.token('identifier', ['identifier'])
const INSTANTIATES_CANONICAL = SearchParameter.reference(
  'instantiates-canonical',
  ['instantiatesCanonical'],
  null
)
/** A medication's code, where the medication is a concept rather than a reference. */
const MEDICATION_CODE = SearchParameter.token('code', ['medicationCodeableConcept'])
const PART_OF = SearchParameter.reference('part-of', ['partOf'], null)
/** The patient a resource names as its `patient`. */
const PATIENT = SearchParameter.reference('patient', ['patient'], 'Patient')
/** The patient a resource names as its `subject`. */
const PATIENT_AS_SUBJECT = SearchParameter.reference('patient', ['subject'], 'Patient')
const STATUS = SearchParameter.token('status', ['status'])
const SUBJECT = SearchParameter.reference('subject', ['subject'], null)

/**
 * Each type's own parameters, sorted by type. The first rows are what the
 * apps search and sort by today: `patient` and `subject`, `identifier`,
 * `name`, `family`, `birthdate`, `code`, `category`, `date`, `authoredon`
 * and `authored`, `status`, `based-on`, `part-of`, `topic` and
 * `instantiates-canonical`, each on the types that have it.
 */
const BY_RESOURCE_TYPE: Readonly<Record<string, readonly SearchParameter.Type[]>> = {
  AllergyIntolerance: [
    CATEGORY,
    SearchParameter.token('code', ['code', 'reaction.substance']),
    SearchParameter.date('date', ['recordedDate']),
    IDENTIFIER,
    PATIENT,
  ],
  CarePlan: [
    BASED_ON,
    CATEGORY,
    SearchParameter.date('date', ['period']),
    IDENTIFIER,
    INSTANTIATES_CANONICAL,
    PART_OF,
    PATIENT_AS_SUBJECT,
    STATUS,
    SUBJECT,
  ],
  Condition: [CATEGORY, CODE, IDENTIFIER, PATIENT_AS_SUBJECT, SUBJECT],
  Consent: [CATEGORY, SearchParameter.date('date', ['dateTime']), IDENTIFIER, PATIENT, STATUS],
  DiagnosticReport: [
    BASED_ON,
    CATEGORY,
    CODE,
    SearchParameter.date('date', ['effectiveDateTime', 'effectivePeriod']),
    IDENTIFIER,
    PATIENT_AS_SUBJECT,
    STATUS,
    SUBJECT,
  ],
  DocumentReference: [
    CATEGORY,
    SearchParameter.date('date', ['date']),
    SearchParameter.token('identifier', ['masterIdentifier', 'identifier']),
    PATIENT_AS_SUBJECT,
    STATUS,
    SUBJECT,
  ],
  Endpoint: [IDENTIFIER, SearchParameter.string('name', ['name']), STATUS],
  Goal: [CATEGORY, IDENTIFIER, PATIENT_AS_SUBJECT, SUBJECT],
  ImagingStudy: [
    // R4 names ImagingStudy's `basedOn` parameter without the hyphen the other types have.
    SearchParameter.reference('basedon', ['basedOn'], null),
    IDENTIFIER,
    PATIENT_AS_SUBJECT,
    STATUS,
    SUBJECT,
  ],
  Immunization: [SearchParameter.date('date', ['occurrenceDateTime']), IDENTIFIER, PATIENT, STATUS],
  List: [
    CODE,
    SearchParameter.date('date', ['date']),
    IDENTIFIER,
    PATIENT_AS_SUBJECT,
    STATUS,
    SUBJECT,
  ],
  Location: [IDENTIFIER, SearchParameter.string('name', ['name', 'alias']), STATUS],
  MedicationAdministration: [MEDICATION_CODE, IDENTIFIER, PATIENT_AS_SUBJECT, STATUS, SUBJECT],
  MedicationDispense: [MEDICATION_CODE, IDENTIFIER, PATIENT_AS_SUBJECT, STATUS, SUBJECT],
  MedicationRequest: [
    SearchParameter.date('authoredon', ['authoredOn']),
    CATEGORY,
    MEDICATION_CODE,
    IDENTIFIER,
    PATIENT_AS_SUBJECT,
    STATUS,
    SUBJECT,
  ],
  MedicationStatement: [
    CATEGORY,
    MEDICATION_CODE,
    IDENTIFIER,
    PART_OF,
    PATIENT_AS_SUBJECT,
    STATUS,
    SUBJECT,
  ],
  Observation: [
    BASED_ON,
    CATEGORY,
    CODE,
    SearchParameter.date('date', ['effectiveDateTime', 'effectivePeriod', 'effectiveInstant']),
    IDENTIFIER,
    PART_OF,
    PATIENT_AS_SUBJECT,
    STATUS,
    SUBJECT,
  ],
  Organization: [IDENTIFIER, SearchParameter.string('name', ['name', 'alias'])],
  Patient: [
    SearchParameter.date('birthdate', ['birthDate']),
    SearchParameter.string('family', ['name.family']),
    IDENTIFIER,
    SearchParameter.string('name', ['name']),
  ],
  PlanDefinition: [
    SearchParameter.date('date', ['date']),
    IDENTIFIER,
    SearchParameter.string('name', ['name']),
    STATUS,
    SearchParameter.token('topic', ['topic']),
  ],
  Practitioner: [
    SearchParameter.string('family', ['name.family']),
    IDENTIFIER,
    SearchParameter.string('name', ['name']),
  ],
  Procedure: [
    BASED_ON,
    CATEGORY,
    CODE,
    SearchParameter.date('date', ['performedDateTime', 'performedPeriod']),
    IDENTIFIER,
    INSTANTIATES_CANONICAL,
    PART_OF,
    PATIENT_AS_SUBJECT,
    STATUS,
    SUBJECT,
  ],
  ServiceRequest: [
    SearchParameter.date('authored', ['authoredOn']),
    BASED_ON,
    CATEGORY,
    CODE,
    IDENTIFIER,
    INSTANTIATES_CANONICAL,
    PATIENT_AS_SUBJECT,
    STATUS,
    SUBJECT,
  ],
}

/** The parameter `resourceType` is searched by as `name`, if it has one. */
const searchParameterNamed = (
  resourceType: string,
  name: string
): Option.Option<SearchParameter.Type> =>
  pipe(
    Rec.get(BY_RESOURCE_TYPE, resourceType),
    Option.getOrElse((): readonly SearchParameter.Type[] => []),
    Arr.appendAll(OF_EVERY_TYPE),
    Arr.findFirst((parameter) => parameter.name === name)
  )

export { BY_RESOURCE_TYPE, OF_EVERY_TYPE, searchParameterNamed }
