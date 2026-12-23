import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { SearchParams } from './search-params.ts'

describe('ListSearchParams', () => {
  it('should carry every declared parameter through the wire unchanged', () => {
    // Arrange — token, reference and string values comma-joined, which the
    // server reads as any of them
    const query = {
      _count: '20',
      _cursor: 'opaque-server-token',
      _id: 'list-1',
      identifier: 'https://clinic.example/list|L-1,https://clinic.example/list|L-2',
      status: 'current',
      code: 'http://loinc.org|11450-4,http://loinc.org|10160-0',
      subject: 'Patient/p-1',
      patient: 'p-1,p-2',
      item: 'Condition/c-1,MedicationRequest/m-1',
      title: 'Home,Problems',
      date: 'ge2026-07',
    }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert — an undeclared key would be dropped on decode and absent here.
    expect(reEncoded).toEqual(query)
  })

  it.each([
    { reason: 'a status outside the List value set', query: { status: 'active' } },
    { reason: 'a date that is not a date', query: { date: 'yesterday' } },
    { reason: 'a _count above the 1000 page ceiling', query: { _count: '1001' } },
  ])('should reject $reason', ({ query }) => {
    expect(Schema.decodeUnknownEither(SearchParams)(query)._tag).toBe('Left')
  })
})
