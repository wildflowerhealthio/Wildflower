import { Option } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import {
  emptyReference,
  makeIdentifier,
  type ReferenceType,
} from '../data-types/complex/identifier-and-reference.ts'
import { patientFieldOf, withPatientReferenceTyped, withSubject } from './patient-reference.ts'
import { namingPatientBy, SAMPLE_RESOURCES } from './sample-resources.test-helpers.ts'

const subject: ReferenceType = {
  ...emptyReference,
  reference: 'Patient/elsewhere',
}

describe('withSubject', () => {
  for (const resource of SAMPLE_RESOURCES) {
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

describe('patientFieldOf', () => {
  test('gives the field each type names its patient in, and none for a type that names none', () => {
    expect(
      SAMPLE_RESOURCES.map((resource) => [
        resource.resourceType,
        Option.getOrNull(patientFieldOf(resource)),
      ])
    ).toEqual(
      SAMPLE_RESOURCES.map((resource) => [
        resource.resourceType,
        ['subject', 'patient'].find((field) => field in resource) ?? null,
      ])
    )
  })
})

describe('withPatientReferenceTyped', () => {
  const chart = makeIdentifier(new URL('https://ehr.example/Patient'), 'p-1')
  const byChart: ReferenceType = { ...emptyReference, identifier: chart }

  for (const resource of SAMPLE_RESOURCES) {
    test(`${resource.resourceType}: types a patient named by an identifier alone as a Patient, and changes nothing else`, () => {
      expect(withPatientReferenceTyped(namingPatientBy(resource, byChart))).toEqual(
        namingPatientBy(resource, { ...byChart, type: 'Patient' })
      )
    })
  }

  test.each<readonly [string, ReferenceType]>([
    ['a reference that gives a type', { ...byChart, type: 'Group' }],
    ['a literal with no type', { ...emptyReference, reference: 'Group/g-1' }],
    ['a literal beside an identifier', { ...byChart, reference: 'Patient/p-1' }],
    ['a display alone', { ...emptyReference, display: 'Tyra Banks' }],
    ['an identifier with no value', { ...emptyReference, identifier: { ...chart, value: null } }],
  ])('leaves %s as written', (_name, held) => {
    for (const resource of SAMPLE_RESOURCES) {
      const naming = namingPatientBy(resource, held)
      expect(withPatientReferenceTyped(naming)).toBe(naming)
    }
  })
})
