/**
 * The reference in which a resource says whose record it is: which field of
 * each resource type holds it, a resource filed on another patient, and the
 * type an untyped reference there is read as. What
 * a resource says there is `PatientSubject.of`'s to read.
 *
 * @packageDocumentation
 */
import { Option } from 'effect'

import {
  isQualifiedIdentifier,
  type ReferenceType,
} from '../data-types/complex/identifier-and-reference.ts'
import type { FhirResource } from './fhir-resource.ts'
import * as ResourceReferences from './resource-references.ts'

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

/** The reference in `resource`'s field for its patient, whether or not it names someone; `null` when it has none, or its type has no such field. */
const referenceInPatientField = (resource: FhirResource): ReferenceType | null => {
  if (namesPatientAsSubject(resource)) return resource.subject
  if (namesPatientAsPatient(resource)) return resource.patient
  return null
}

/** The field `resource`'s type names the patient it is about in ({@link PATIENT_FIELDS}); `None` for a type that names none. */
const patientFieldOf = ({ resourceType }: FhirResource): Option.Option<PatientField> =>
  Option.fromNullable(PATIENT_FIELDS[resourceType])

/**
 * `patientReference`, held in a resource's field for its patient, with
 * `type` `Patient` when it names its patient by a qualified identifier
 * alone and gives no `type`; any other reference as it is.
 *
 * @remarks
 * R4 leaves `Reference.type` optional, and an identifier names a resource
 * of a type its field allows, so the field is what says this one names a
 * Patient. A literal says its own type, so a reference with one is left as
 * written.
 */
const typedAsPatientWhenUntyped = (patientReference: ReferenceType): ReferenceType =>
  patientReference.type === null &&
  patientReference.reference === null &&
  patientReference.identifier !== null &&
  isQualifiedIdentifier(patientReference.identifier)
    ? { ...patientReference, type: 'Patient' }
    : patientReference

/**
 * `resource` with the reference in its field for its patient typed as a
 * Patient when it gives no type ({@link typedAsPatientWhenUntyped}); a
 * resource nothing changes in as itself.
 *
 * @remarks
 * For a caller that looks references up as logical references
 * (`LogicalReference.tryFromReference`), which an untyped one is not.
 */
const withPatientReferenceTyped = <TResource extends FhirResource>(
  resource: TResource
): TResource =>
  Option.match(patientFieldOf(resource), {
    onNone: () => resource,
    onSome: (patientField) =>
      ResourceReferences.mapReferences(resource, (reference, path) =>
        path === patientField ? typedAsPatientWhenUntyped(reference) : reference
      ),
  })

/**
 * Whether `resource`'s type is always about one patient. A `List` is not,
 * though it can name one: R4 gives it a `subject` only when everything it
 * lists shares one.
 */
const isAboutOnePatient = ({ resourceType }: FhirResource): boolean =>
  PATIENT_FIELDS[resourceType] !== null && resourceType !== 'List'

export {
  isAboutOnePatient,
  patientFieldOf,
  referenceInPatientField,
  typedAsPatientWhenUntyped,
  withPatientReferenceTyped,
  withSubject,
}
