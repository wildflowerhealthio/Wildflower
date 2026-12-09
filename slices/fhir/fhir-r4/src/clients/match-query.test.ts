import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { FhirResourceSchema } from '../resources/index.ts'
import { MatchQuery } from './index.ts'

const decodeResource = Schema.decodeUnknownSync(FhirResourceSchema)

const identifiersOf = (wire: object): readonly (readonly [string | undefined, string | null])[] =>
  MatchQuery.qualifiedIdentifiersOf(decodeResource(wire)).map(({ system, value }) => [
    system?.href,
    value,
  ])

describe('MatchQuery.qualifiedIdentifiersOf', () => {
  it('should give the qualified identifiers of a type with an identifier element', () => {
    // Arrange — one qualified identifier, and one with no system
    const patient = {
      resourceType: 'Patient',
      identifier: [{ system: 'https://shoppers.example/customer', value: '1' }, { value: '2' }],
    }

    // Act / Assert
    expect(identifiersOf(patient)).toEqual([['https://shoppers.example/customer', '1']])
  })

  it.each([
    { resourceType: 'Binary', contentType: 'text/plain' },
    {
      resourceType: 'Provenance',
      target: [{ reference: 'Observation/obs-1' }],
      recorded: '2026-12-01T09:30:00.000Z',
      agent: [{ who: { reference: 'Patient/p-1' } }],
    },
  ])('should give none for a $resourceType, which R4 gives no identifier element', (wire) => {
    expect(identifiersOf(wire)).toEqual([])
  })
})
