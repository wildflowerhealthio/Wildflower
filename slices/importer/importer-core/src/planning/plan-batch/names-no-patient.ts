/**
 * Names no patient: which types are one patient's record, and when a
 * resource of one does not say whose.
 *
 * @packageDocumentation
 */
import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import { type FhirResourceWithoutId, LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Match, Option, Predicate } from 'effect'

import { formatKinds, isSourceFileOf } from '../../formats/index.ts'

/** `resource`'s `subject`, empty when it has none. */
const subjectOf = (resource: {
  readonly subject: IdentifierAndReference.ReferenceType | null
}): Option.Option<IdentifierAndReference.ReferenceType> =>
  Option.some(resource.subject ?? IdentifierAndReference.emptyReference)

/** `resource`'s `patient`, empty when it has none. */
const patientOf = (resource: {
  readonly patient: IdentifierAndReference.ReferenceType | null
}): Option.Option<IdentifierAndReference.ReferenceType> =>
  Option.some(resource.patient ?? IdentifierAndReference.emptyReference)

/** No reference: a resource of this type is not one patient's record. */
const notOnePatients = (): Option.Option<IdentifierAndReference.ReferenceType> => Option.none()

/**
 * The reference in which a clinical resource names its patient, empty when it
 * has none; `None` for a type that is not one patient's record.
 *
 * @remarks
 * Exhaustive over `FhirResource`, so a type added to it states here whether
 * it is one. A `List` is not: R4 gives it a `subject` only when everything it
 * lists shares one.
 */
const patientReferenceIfClinical = Match.type<FhirResourceWithoutId>().pipe(
  Match.discriminatorsExhaustive('resourceType')({
    AllergyIntolerance: patientOf,
    Binary: notOnePatients,
    CarePlan: subjectOf,
    Condition: subjectOf,
    Consent: patientOf,
    DiagnosticReport: subjectOf,
    DocumentReference: subjectOf,
    Endpoint: notOnePatients,
    Goal: subjectOf,
    ImagingStudy: subjectOf,
    Immunization: patientOf,
    List: notOnePatients,
    Location: notOnePatients,
    MedicationAdministration: subjectOf,
    MedicationDispense: subjectOf,
    MedicationRequest: subjectOf,
    MedicationStatement: subjectOf,
    Observation: subjectOf,
    Organization: notOnePatients,
    Patient: notOnePatients,
    PlanDefinition: notOnePatients,
    Practitioner: notOnePatients,
    Procedure: subjectOf,
    Provenance: notOnePatients,
    ServiceRequest: subjectOf,
  })
)

/**
 * Whether `reference` names someone: by a literal, or by a logical reference
 * (`LogicalReference.tryFromReference`).
 *
 * @remarks
 * A `display` alone, or an identifier with no type, system or value, can be
 * linked to no record, so it names no one. A logical reference no record
 * answers to still says who the record is about. The type named is not read:
 * R4 lets a `subject` be a Group, a Device or a Location.
 */
const namesSomeone = (reference: IdentifierAndReference.ReferenceType): boolean =>
  reference.reference !== null || Option.isSome(LogicalReference.tryFromReference(reference))

/** Whether `resource` is a source file of any format (`isSourceFileOf`), which is about a file, not a patient. */
const isSourceFile = (resource: FhirResourceWithoutId): boolean =>
  formatKinds.some((kind) => isSourceFileOf(kind, resource))

/**
 * Whether `resource` is a clinical resource that names no patient: its type
 * is one patient's record ({@link patientReferenceIfClinical}), and its
 * reference to that patient is absent or names no one ({@link namesSomeone}).
 * Never a source file ({@link isSourceFile}).
 */
const namesNoPatient = (resource: FhirResourceWithoutId): boolean =>
  Option.exists(patientReferenceIfClinical(resource), Predicate.not(namesSomeone)) &&
  !isSourceFile(resource)

export { namesNoPatient }
