import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { CATALOG_PATH } from '@wildflowerhealthio/app-catalog-core-js/location'
import { describe, expect, it } from 'vite-plus/test'

import { WILDFLOWER_CATALOG_SOURCE } from '../index.ts'

describe('WILDFLOWER_CATALOG_SOURCE', () => {
  it('should read the catalog AppCatalog.CATALOG_URL names', () => {
    expect(new URL(CATALOG_PATH, WILDFLOWER_CATALOG_SOURCE.baseUrl).href).toBe(
      AppCatalog.CATALOG_URL
    )
  })
})
