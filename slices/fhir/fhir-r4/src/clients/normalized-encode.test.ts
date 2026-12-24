import { Arbitrary, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type FhirResource, type FhirResourceWithId, Patient } from '../resources/index.ts'
import {
  encodedFieldsOf,
  normalizedEncode,
  normalizedFieldsOf,
  SERVER_MANAGED_META_FIELDS,
  withoutServerManagedMeta,
} from './normalized-encode.ts'

const genWithId = <A extends FhirResource, I>(
  schema: Schema.Schema<A, I>,
  id: string
): A & { readonly id: string } => {
  const value = fc.sample(Arbitrary.make(schema), { numRuns: 1, seed: 11 })[0]
  if (value === undefined) throw new Error('unreachable: one sample requested')
  return { ...value, id }
}

type PatientType = Extract<FhirResourceWithId, { readonly resourceType: 'Patient' }>

const makePatient = (id: string): PatientType => genWithId(Patient.Schema, id)

const encodePatient = Schema.encodeSync(Patient.Schema)

describe('normalizedEncode', () => {
  it('should drop the id, so a stored resource carries none', () => {
    const encoded = Option.getOrThrow(normalizedEncode(makePatient('dropped-1')))

    expect(encoded).not.toHaveProperty('id')
  })
})

describe('normalizedFieldsOf', () => {
  it('should give the top-level fields normalizedEncode writes, by name', () => {
    // Arrange
    const patient = makePatient('fields-1')

    // Act
    const fields = Option.getOrThrow(normalizedFieldsOf(patient))

    // Assert
    expect(fields).toEqual(Option.getOrThrow(normalizedEncode(patient)))
  })
})

describe('encodedFieldsOf', () => {
  it('should give every top-level field as the schema encodes it, its id included', () => {
    // Arrange
    const patient = makePatient('encoded-1')

    // Act
    const fields = Option.getOrThrow(encodedFieldsOf(patient))

    // Assert
    expect(fields).toEqual(encodePatient(patient))
  })
})

describe('SERVER_MANAGED_META_FIELDS', () => {
  it('lists the three fields dropped before comparing', () => {
    expect(SERVER_MANAGED_META_FIELDS).toEqual(['versionId', 'lastUpdated', 'source'])
  })
})

describe('withoutServerManagedMeta', () => {
  it("should drop only the server-managed fields from a record's meta", () => {
    expect(
      withoutServerManagedMeta({
        resourceType: 'Observation',
        id: 'o1',
        meta: {
          versionId: '3',
          lastUpdated: '2026-01-01T00:00:00Z',
          source: 'x',
          profile: [],
          tag: [{ code: 'imported' }],
        },
      })
    ).toEqual({
      resourceType: 'Observation',
      id: 'o1',
      meta: { profile: [], tag: [{ code: 'imported' }] },
    })
  })

  it('should drop meta when nothing but server-managed fields has a value in it', () => {
    expect(
      withoutServerManagedMeta({
        resourceType: 'Observation',
        id: 'o1',
        meta: { versionId: '3', profile: [], security: null, tag: [] },
      })
    ).toEqual({ resourceType: 'Observation', id: 'o1' })
  })

  it.each([
    ['a record with no meta', { resourceType: 'Patient' }],
    ['a string', 'Patient'],
  ])('should leave %s as it is', (_case, value) => {
    expect(withoutServerManagedMeta(value)).toEqual(value)
  })
})
