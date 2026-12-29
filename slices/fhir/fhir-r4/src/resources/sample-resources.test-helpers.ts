import { Arbitrary, FastCheck as fc, type Schema } from 'effect'

import type { ReferenceType } from '../data-types/complex/identifier-and-reference.ts'
import {
  AllergyIntolerance,
  Binary,
  CarePlan,
  Condition,
  Consent,
  DiagnosticReport,
  DocumentReference,
  Endpoint,
  type FhirResource,
  Goal,
  ImagingStudy,
  Immunization,
  List,
  Location,
  MedicationAdministration,
  MedicationDispense,
  MedicationRequest,
  MedicationStatement,
  Observation,
  Organization,
  Patient,
  PlanDefinition,
  Practitioner,
  Procedure,
  Provenance,
  ServiceRequest,
} from './index.ts'

/** One sample of `schema`, the same every run. */
const sample = <A, I>(schema: Schema.Schema<A, I>, seed: number): A => {
  const [value] = fc.sample(Arbitrary.make(schema), { numRuns: 1, seed })
  if (value === undefined) throw new Error('unreachable: one sample requested')
  return value
}

/** One resource of each type in the closed union; `satisfies` keeps it complete. */
const SAMPLES_BY_TYPE = {
  AllergyIntolerance: sample(AllergyIntolerance.Schema, 1),
  Binary: sample(Binary.Schema, 2),
  CarePlan: sample(CarePlan.Schema, 3),
  Condition: sample(Condition.Schema, 4),
  Consent: sample(Consent.Schema, 5),
  DiagnosticReport: sample(DiagnosticReport.Schema, 6),
  DocumentReference: sample(DocumentReference.Schema, 7),
  Endpoint: sample(Endpoint.Schema, 8),
  Goal: sample(Goal.Schema, 9),
  ImagingStudy: sample(ImagingStudy.Schema, 10),
  Immunization: sample(Immunization.Schema, 11),
  List: sample(List.Schema, 12),
  Location: sample(Location.Schema, 13),
  MedicationAdministration: sample(MedicationAdministration.Schema, 14),
  MedicationDispense: sample(MedicationDispense.Schema, 15),
  MedicationRequest: sample(MedicationRequest.Schema, 16),
  MedicationStatement: sample(MedicationStatement.Schema, 17),
  Observation: sample(Observation.Schema, 18),
  Organization: sample(Organization.Schema, 19),
  Patient: sample(Patient.Schema, 20),
  PlanDefinition: sample(PlanDefinition.Schema, 21),
  Practitioner: sample(Practitioner.Schema, 22),
  Procedure: sample(Procedure.Schema, 23),
  Provenance: sample(Provenance.Schema, 24),
  ServiceRequest: sample(ServiceRequest.Schema, 25),
} satisfies Record<FhirResource['resourceType'], FhirResource>

/** One resource of each type in the closed union. */
const SAMPLE_RESOURCES: readonly FhirResource[] = Object.values(SAMPLES_BY_TYPE)

/** `resource` with `reference` in whichever field it names its patient in, or as it is when it has neither. */
const namingPatientBy = (resource: FhirResource, reference: ReferenceType): FhirResource => {
  if ('subject' in resource) return { ...resource, subject: reference }
  if ('patient' in resource) return { ...resource, patient: reference }
  return resource
}

export { namingPatientBy, SAMPLE_RESOURCES, SAMPLES_BY_TYPE }
