import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { SearchParams } from './search-params.ts'

describe('MedicationStatementSearchParams', () => {
  it('should carry every declared parameter through the wire unchanged', () => {
    // Arrange — token and reference values comma-joined, to match any of them
    const query = {
      _count: '20',
      _cursor: 'opaque-server-token',
      _id: 'vitamin-d',
      identifier: 'http://example.com/statements|s-1,http://example.com/statements|s-2',
      status: 'active',
      category: 'http://terminology.hl7.org/CodeSystem/medication-statement-category|community',
      code: 'http://www.nlm.nih.gov/research/umls/rxnorm|316672,http://www.nlm.nih.gov/research/umls/rxnorm|392263',
      medication: 'Medication/m-1',
      subject: 'Patient/p-1',
      patient: 'p-1,p-2',
      effective: 'ge2026-11-01',
      source: 'Patient/p-1',
    }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert — an undeclared key would be dropped on decode and absent here.
    expect(reEncoded).toEqual(query)
  })

  it.each([
    { reason: 'a status outside the MedicationStatement value set', query: { status: 'draft' } },
    { reason: 'a _count above the 1000 page ceiling', query: { _count: '1001' } },
    { reason: 'an effective date with an unknown prefix', query: { effective: 'xx2026' } },
  ])('should reject $reason', ({ query }) => {
    expect(Schema.decodeUnknownEither(SearchParams)(query)._tag).toBe('Left')
  })
})
