/**
 * The reference in which a resource says whose record it is: which field of
 * each resource type holds it, a resource filed on another patient, and
 * whether a resource names them or leaves them out.
 *
 * @packageDocumentation
 */
import { Option } from 'effect'

import type { ReferenceType } from '../data-types/complex/identifier-and-reference.ts'
import type { FhirResource } from './fhir-resource.ts'
import * as LogicalReference from './logical-reference.ts'

/** A field R4 names a resource's patient in. */
type PatientField = 'subject' | 'patient'

/** The {@link PatientField} `TResource` has; `null` when it has neither. */
type PatientFieldOf<TResource> = [keyof TResource & PatientField] extends [never]
  ? null
  : keyof TResource & PatientField

/**
 * The field each resource type names the patient it is about in, `null` for
 * a type that names none.
 *
 * @remarks
 * Checked against each resource's own fields, so a type added to
 * `FhirResource`, or a field given the wrong name, fails to compile.
 */
const PATIENT_FIELDS = {
  AllergyIntolerance: 'patient',
  Binary: null,
  CarePlan: 'subject',
  Condition: 'subject',
  Consent: 'patient',
  DiagnosticReport: 'subject',
  DocumentReference: 'subject',
  Endpoint: null,
  Goal: 'subject',
  ImagingStudy: 'subject',
  Immunization: 'patient',
  List: 'subject',
  Location: null,
  MedicationAdministration: 'subject',
  MedicationDispense: 'subject',
  MedicationRequest: 'subject',
  MedicationStatement: 'subject',
  Observation: 'subject',
  Organization: null,
  Patient: null,
  PlanDefinition: null,
  Practitioner: null,
  Procedure: 'subject',
  Provenance: null,
  ServiceRequest: 'subject',
} as const satisfies {
  readonly [TResource in FhirResource as TResource['resourceType']]: PatientFieldOf<TResource>
}

/** A resource of a type that names its patient in `TField` ({@link PATIENT_FIELDS}). */
type NamingPatientIn<TField extends PatientField> = Extract<
  FhirResource,
  { readonly [TKey in TField]: ReferenceType | null }
>

/** Whether `resource`'s type names its patient as `subject`. */
const namesPatientAsSubject = (resource: FhirResource): resource is NamingPatientIn<'subject'> =>
  PATIENT_FIELDS[resource.resourceType] === 'subject'

/** Whether `resource`'s type names its patient as `patient`. */
const namesPatientAsPatient = (resource: FhirResource): resource is NamingPatientIn<'patient'> =>
  PATIENT_FIELDS[resource.resourceType] === 'patient'

/**
 * `resource` filed on `subject` instead of the patient it names, if its type
 * names one as `subject`; any other resource (a `Patient`, a `Practitioner`, a
 * `Binary`, an `Immunization` or an `AllergyIntolerance`, which name their
 * patient as `patient`) unchanged.
 *
 * @remarks
 * For resources one import made that belong on a Patient another import
 * made — a lab result or imaging study filed on the person's pharmacy Patient.
 */
const withSubject =
  (subject: ReferenceType) =>
  (resource: FhirResource): FhirResource =>
    namesPatientAsSubject(resource) ? { ...resource, subject } : resource

/** The reference `resource` names its patient by; `None` when it has none, or its type has no field for one. */
const patientReferenceOf = (resource: FhirResource): Option.Option<ReferenceType> => {
  if (namesPatientAsSubject(resource)) return Option.fromNullable(resource.subject)
  if (namesPatientAsPatient(resource)) return Option.fromNullable(resource.patient)
  return Option.none()
}

/**
 * Whether `reference` names someone: by a literal, or by a logical reference
 * (`LogicalReference.tryFromReference`).
 *
 * @remarks
 * A `display` alone, or an identifier with no type, system or value, can be
 * linked to no record, so it names no one. A logical reference no record
 * answers to still says who the resource is about. The type named is not
 * read: R4 lets a `subject` be a Group, a Device or a Location.
 */
const namesSomeone = (reference: ReferenceType): boolean =>
  reference.reference !== null || Option.isSome(LogicalReference.tryFromReference(reference))

/** Whether `resource` says who it is about: its reference to its patient ({@link patientReferenceOf}) names someone ({@link namesSomeone}). */
const namesPatient = (resource: FhirResource): boolean =>
  Option.exists(patientReferenceOf(resource), namesSomeone)

/** The field `resource`'s type names the patient it is about in ({@link PATIENT_FIELDS}); `None` for a type that names none. */
const patientFieldOf = ({ resourceType }: FhirResource): Option.Option<PatientField> =>
  Option.fromNullable(PATIENT_FIELDS[resourceType])

/**
 * Whether `resource`'s type is always about one patient. A `List` is not,
 * though it can name one: R4 gives it a `subject` only when everything it
 * lists shares one.
 */
const isAboutOnePatient = ({ resourceType }: FhirResource): boolean =>
  PATIENT_FIELDS[resourceType] !== null && resourceType !== 'List'

/**
 * Whether `resource` is about one patient and does not say who
 * ({@link namesPatient}): its reference to them is absent or names no one.
 * `false` for a type that is not always about one ({@link isAboutOnePatient}).
 */
const isMissingPatient = (resource: FhirResource): boolean =>
  isAboutOnePatient(resource) && !namesPatient(resource)

export { isMissingPatient, namesPatient, patientFieldOf, patientReferenceOf, withSubject }
