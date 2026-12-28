import { readFileSync } from 'node:fs'

import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { CATALOG_PATH } from '@wildflowerhealthio/app-catalog-core-js/location'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { PUBLIC_CATALOG_SOURCE } from '../index.ts'

/** The catalog file the catalog site publishes, read from disk rather than through the build. */
const PUBLISHED_CATALOG_FILE = new URL(
  '../../../../app-catalog/app-catalog-web/public/apps.json',
  import.meta.url
)

describe('PUBLIC_CATALOG_SOURCE', () => {
  it('should read the catalog AppCatalog.CATALOG_URL names', () => {
    expect(new URL(CATALOG_PATH, PUBLIC_CATALOG_SOURCE.baseUrl).href).toBe(AppCatalog.CATALOG_URL)
  })

  it("should bundle exactly the catalog site's committed public/apps.json", () => {
    const publishedCatalog = Schema.decodeUnknownSync(AppCatalog.Catalog)(
      JSON.parse(readFileSync(PUBLISHED_CATALOG_FILE, 'utf8'))
    )
    expect(PUBLIC_CATALOG_SOURCE.bundledCatalog).toEqual(Option.some(publishedCatalog))
  })
})
