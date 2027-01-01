import { describe, expect, it } from 'vite-plus/test'

import { appCatalogPageFor } from '../index.ts'

describe('appCatalogPageFor', () => {
  it('opens the App Catalog’s public page for the server, as `iss`', () => {
    expect(appCatalogPageFor('https://turing.wildflower.example')).toBe(
      'https://app-catalog.wildflowerhealth.io/?iss=https%3A%2F%2Fturing.wildflower.example'
    )
  })
})
