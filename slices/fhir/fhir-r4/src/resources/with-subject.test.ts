import { Arbitrary, FastCheck as fc, type Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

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
import { SUBJECT_RESOURCE_TYPES, withSubject } from './with-subject.ts'

/** One sample of `schema`, the same every run. */
const sample = <A, I>(schema: Schema.Schema<A, I>, seed: number): A => {
  const [value] = fc.sample(Arbitrary.make(schema), { numRuns: 1, seed })
  if (value === undefined) throw new Error('unreachable: one sample requested')
  return value
}

/** One resource of each type in the closed union; `satisfies` keeps it complete. */
const SAMPLES = {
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

const resources: readonly FhirResource[] = Object.values(SAMPLES)

const subject: ReferenceType = {
  id: null,
  extension: [],
  display: null,
  identifier: null,
  reference: 'Patient/elsewhere',
  type: null,
}

describe('withSubject', () => {
  // Derived from the schemas, so a resource type added with a `subject` and
  // left out of SUBJECT_RESOURCE_TYPES fails here.
  test('covers exactly the resource types whose schema has a subject', () => {
    expect(
      resources
        .filter((resource) => 'subject' in resource)
        .map((resource) => resource.resourceType)
        .toSorted()
    ).toEqual([...SUBJECT_RESOURCE_TYPES].toSorted())
  })

  for (const resource of resources) {
    test(`${resource.resourceType}: changes the subject and nothing else`, () => {
      const filed = withSubject(subject)(resource)
      if ('subject' in resource) {
        expect(filed).toEqual({ ...resource, subject })
      } else {
        expect(filed).toBe(resource)
      }
    })
  }
})
