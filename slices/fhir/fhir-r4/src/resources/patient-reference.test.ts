import { Option } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import {
  emptyReference,
  type ReferenceType,
} from '../data-types/complex/identifier-and-reference.ts'
import { patientFieldOf, withSubject } from './patient-reference.ts'
import { SAMPLE_RESOURCES } from './sample-resources.test-helpers.ts'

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
