import { DateTime, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { SearchParams } from './search-params.ts'

describe('MedicationAdministrationSearchParams', () => {
  it('should carry every declared parameter through the wire unchanged', () => {
    // Arrange
    const query = {
      _count: '20',
      _cursor: 'opaque-server-token',
      _id: 'dose-1',
      identifier: 'http://example.com/doses|d-1',
      status: 'completed',
      code: 'http://www.nlm.nih.gov/research/umls/rxnorm|197361',
      medication: 'Medication/amlodipine-5',
      subject: 'Patient/p-1',
      patient: 'p-1',
      'effective-time': 'ge2026-12-01',
      request: 'MedicationRequest/mr-1',
    }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert — an undeclared key would be dropped on decode and absent here.
    expect(reEncoded).toEqual(query)
  })

  it.each([
    { param: '_id', wire: 'dose-1,dose-2' },
    { param: 'identifier', wire: 'http://example.com/doses|d-1,http://example.com/doses|d-2' },
    { param: 'code', wire: 'http://www.nlm.nih.gov/research/umls/rxnorm|197361,|C09AA02' },
    { param: 'medication', wire: 'Medication/amlodipine-5,Medication/ramipril-10' },
    { param: 'subject', wire: 'Patient/p-1,Patient/p-2' },
    { param: 'patient', wire: 'p-1,p-2' },
    { param: 'request', wire: 'MedicationRequest/mr-1,MedicationRequest/mr-2' },
  ])('should send a comma-joined "$param" as written, so the server ORs it', ({ param, wire }) => {
    // Arrange
    const query = { [param]: wire }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert
    expect(reEncoded).toEqual(query)
  })

  it('should decode a prefixed partial-precision effective-time to the period it ranges over', () => {
    // Act
    const decoded = Schema.decodeUnknownSync(SearchParams)({ 'effective-time': 'ge2026-12' })

    // Assert
    expect(decoded).toSchemaEqual(SearchParams, {
      'effective-time': {
        prefix: Option.some('ge' as const),
        value: '2026-12',
        lowerBound: DateTime.unsafeMake('2026-12-01T00:00:00.000Z'),
        upperBound: DateTime.unsafeMake('2026-12-31T23:59:59.999Z'),
      },
    })
  })

  it.each([
    {
      reason: 'a status outside the MedicationAdministration value set',
      query: { status: 'active' },
    },
    { reason: 'several comma-joined statuses', query: { status: 'completed,not-done' } },
    { reason: 'an effective-time with an unknown prefix', query: { 'effective-time': 'xx2026' } },
    { reason: 'a _count above the 1000 page ceiling', query: { _count: '1001' } },
  ])('should reject $reason', ({ query }) => {
    expect(Schema.decodeUnknownEither(SearchParams)(query)._tag).toBe('Left')
  })
})
