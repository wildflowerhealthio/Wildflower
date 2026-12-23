import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, FastCheck as fc, Option, type Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import {
  emptyReference,
  makeIdentifier,
  ReferenceSchema,
  type ReferenceType,
} from '../data-types/complex/identifier-and-reference.ts'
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
import {
  isMissingPatient,
  patientFieldOf,
  patientReferenceOf,
  withSubject,
} from './patient-reference.ts'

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
  ...emptyReference,
  reference: 'Patient/elsewhere',
}

describe('withSubject', () => {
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

/** `resource` with `reference` in whichever field it names its patient in, or as it is when it has neither. */
const namingPatientBy = (resource: FhirResource, reference: ReferenceType): FhirResource => {
  if ('subject' in resource) return { ...resource, subject: reference }
  if ('patient' in resource) return { ...resource, patient: reference }
  return resource
}

describe('patientFieldOf', () => {
  test('gives the field each type names its patient in, and none for a type that names none', () => {
    expect(
      resources.map((resource) => [
        resource.resourceType,
        Option.getOrNull(patientFieldOf(resource)),
      ])
    ).toEqual(
      resources.map((resource) => [
        resource.resourceType,
        ['subject', 'patient'].find((field) => field in resource) ?? null,
      ])
    )
  })
})

describe('patientReferenceOf', () => {
  test('gives the reference of every type with a field for a patient, a List included, only when it names someone', () => {
    const typesNaming = (reference: ReferenceType): readonly string[] =>
      resources
        .map((resource) => namingPatientBy(resource, reference))
        .filter((resource) => Option.contains(patientReferenceOf(resource), reference))
        .map(({ resourceType }) => resourceType)

    expect({ named: typesNaming(subject), unnamed: typesNaming(emptyReference) }).toEqual({
      named: resources
        .filter((resource) => 'subject' in resource || 'patient' in resource)
        .map(({ resourceType }) => resourceType),
      unnamed: [],
    })
  })
})

describe('isMissingPatient', () => {
  test('asks the types always about one patient, and no other, a List with no subject included', () => {
    const missingTypes = resources
      .filter((resource) => isMissingPatient(namingPatientBy(resource, emptyReference)))
      .map(({ resourceType }) => resourceType)

    expect(missingTypes).toEqual([
      'AllergyIntolerance',
      'CarePlan',
      'Condition',
      'Consent',
      'DiagnosticReport',
      'DocumentReference',
      'Goal',
      'ImagingStudy',
      'Immunization',
      'MedicationAdministration',
      'MedicationDispense',
      'MedicationRequest',
      'MedicationStatement',
      'Observation',
      'Procedure',
      'ServiceRequest',
    ])
  })

  test('finds no resource of any type missing the patient it names', () => {
    expect(
      resources.filter((resource) => isMissingPatient(namingPatientBy(resource, subject)))
    ).toEqual([])
  })

  const chart = makeIdentifier(new URL('https://ehr.example/Patient'), 'p-1')
  test.each<readonly [string, ReferenceType | null, boolean]>([
    ['no subject', null, true],
    ['an empty one', emptyReference, true],
    ['a display alone', { ...emptyReference, display: 'Tyra Ashford' }, true],
    [
      'a type and a qualified identifier',
      { ...emptyReference, type: 'Patient', identifier: chart },
      false,
    ],
    ['an identifier with no type', { ...emptyReference, identifier: chart }, true],
    [
      'an identifier with no system',
      { ...emptyReference, type: 'Patient', identifier: { ...chart, system: null } },
      true,
    ],
  ])('reads a subject holding %s', (_, held, expected) => {
    expect(isMissingPatient({ ...SAMPLES.Observation, subject: held })).toBe(expected)
  })

  test('property: a literal always names someone, and neither a literal nor an identifier never does', () => {
    fc.assert(
      fc.property(Arbitrary.make(ReferenceSchema), (held) => {
        const [withLiteral, withNeither] = [
          { ...held, reference: 'Patient/p-1' },
          { ...held, reference: null, identifier: null },
        ].map((reference) => isMissingPatient({ ...SAMPLES.Observation, subject: reference }))

        expect({ withLiteral, withNeither }).toEqual({ withLiteral: false, withNeither: true })
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
