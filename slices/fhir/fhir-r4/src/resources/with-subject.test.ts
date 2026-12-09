import { Arbitrary, FastCheck as fc, type Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import type { ReferenceType } from '../data-types/complex/identifier-and-reference.ts'
import {
  AllergyIntolerance,
  Binary,
  CarePlan,
  Condition,
  DiagnosticReport,
  DocumentReference,
  Endpoint,
  type FhirResource,
  Goal,
  ImagingStudy,
  Immunization,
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
  DiagnosticReport: sample(DiagnosticReport.Schema, 5),
  DocumentReference: sample(DocumentReference.Schema, 6),
  Endpoint: sample(Endpoint.Schema, 23),
  Goal: sample(Goal.Schema, 7),
  ImagingStudy: sample(ImagingStudy.Schema, 8),
  Immunization: sample(Immunization.Schema, 9),
  Location: sample(Location.Schema, 10),
  MedicationAdministration: sample(MedicationAdministration.Schema, 11),
  MedicationDispense: sample(MedicationDispense.Schema, 12),
  MedicationRequest: sample(MedicationRequest.Schema, 13),
  MedicationStatement: sample(MedicationStatement.Schema, 14),
  Observation: sample(Observation.Schema, 15),
  Organization: sample(Organization.Schema, 16),
  Patient: sample(Patient.Schema, 17),
  PlanDefinition: sample(PlanDefinition.Schema, 18),
  Practitioner: sample(Practitioner.Schema, 19),
  Procedure: sample(Procedure.Schema, 20),
  Provenance: sample(Provenance.Schema, 21),
  ServiceRequest: sample(ServiceRequest.Schema, 22),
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
