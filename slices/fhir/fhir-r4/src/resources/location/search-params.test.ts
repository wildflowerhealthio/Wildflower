import { Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { SearchParams } from './search-params.ts'

describe('LocationSearchParams', () => {
  it.each([
    { reason: 'a bare value', wire: '4821' },
    { reason: 'the system|value form', wire: 'https://rexall.example/store|4821' },
    {
      reason: 'several comma-joined tokens',
      wire: 'https://rexall.example/store|4821,https://shoppers.example/store|1123',
    },
  ])('should carry an identifier given as $reason through the wire unchanged', ({ wire }) => {
    // Arrange
    const query = { identifier: wire }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert — an undeclared key would be dropped on decode and absent here.
    expect(reEncoded).toEqual(query)
  })

  it('should carry the name, address and type parameters through the wire unchanged', () => {
    // Arrange
    const query = {
      name: 'Rexall',
      address: 'King St',
      'address-city': 'Toronto',
      'address-postalcode': 'M5X',
      type: 'http://terminology.hl7.org/CodeSystem/v3-RoleCode|PHARM',
    }

    // Act
    const reEncoded = Schema.encodeSync(SearchParams)(Schema.decodeUnknownSync(SearchParams)(query))

    // Assert
    expect(reEncoded).toEqual(query)
  })
})
