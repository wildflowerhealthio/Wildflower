import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { SearchParams } from './search-params.ts'

describe('EndpointSearchParams', () => {
  it('should carry every declared parameter through the wire unchanged', () => {
    // Arrange
    const query = {
      _count: '20',
      _cursor: 'opaque-server-token',
      _id: 'endpoint-1',
      identifier: 'https://apps.example/id|lifting',
      name: 'Lifting',
      status: 'active',
      'connection-type':
        'http://terminology.hl7.org/CodeSystem/endpoint-connection-type|hl7-fhir-rest',
    }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert — an undeclared key would be dropped on decode and absent here.
    expect(reEncoded).toEqual(query)
  })

  it('should pass comma-joined values through as written, for the server to OR', () => {
    // Arrange
    const query = {
      identifier: 'https://apps.example/id|lifting,https://apps.example/id|plots',
      name: 'Lifting,Plots',
      'connection-type': 'hl7-fhir-rest,dicom-wado-rs',
    }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert
    expect(reEncoded).toEqual(query)
  })

  it.each([
    { reason: 'a status outside the EndpointStatus value set', query: { status: 'retired' } },
    { reason: 'a _count above the 1000 page ceiling', query: { _count: '1001' } },
  ])('should reject $reason', ({ query }) => {
    expect(Schema.decodeUnknownEither(SearchParams)(query)._tag).toBe('Left')
  })
})
