import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { SearchParams } from './search-params.ts'

describe('OrganizationSearchParams', () => {
  it.each([
    { reason: 'a bare value', wire: '1123' },
    { reason: 'the system|value form', wire: 'https://shoppers.example/store|1123' },
    {
      reason: 'several comma-joined tokens',
      wire: 'https://shoppers.example/store|1123,https://rexall.example/store|4012',
    },
  ])('should carry an identifier given as $reason through the wire unchanged', ({ wire }) => {
    // Arrange
    const query = { identifier: wire }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert — an undeclared key would be dropped on decode and absent here.
    expect(reEncoded).toEqual(query)
  })

  it('should carry the name and address parameters through the wire unchanged', () => {
    // Arrange
    const query = { name: 'Shoppers Drug Mart', address: 'Toronto' }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert
    expect(reEncoded).toEqual(query)
  })
})
