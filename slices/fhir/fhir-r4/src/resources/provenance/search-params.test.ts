import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { SearchParams } from './search-params.ts'

describe('ProvenanceSearchParams', () => {
  it('should carry every declared parameter through the wire unchanged', () => {
    // Arrange
    const query = {
      _count: '20',
      _cursor: 'opaque-server-token',
      _id: 'prov-1',
      target: 'Observation/obs-1',
      patient: 'Patient/p-1',
      entity: 'DocumentReference/lab-report-pdf',
      agent: 'Device/importer',
      recorded: 'ge2026-12-01',
    }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert — an undeclared key would be dropped on decode and absent here.
    expect(reEncoded).toEqual(query)
  })

  it('should carry a comma-joined reference value through as written, to match any of them', () => {
    // Arrange — "where did either of these records come from"
    const query = { target: 'Observation/obs-1,DiagnosticReport/rep-1' }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert
    expect(reEncoded).toEqual(query)
  })

  it.each([
    { reason: 'a _count above the 1000 page ceiling', query: { _count: '1001' } },
    { reason: 'a recorded date with an unknown prefix', query: { recorded: 'xx2026' } },
  ])('should reject $reason', ({ query }) => {
    expect(Schema.decodeUnknownEither(SearchParams)(query)._tag).toBe('Left')
  })
})
