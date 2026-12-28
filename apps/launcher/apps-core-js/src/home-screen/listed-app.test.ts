import { HttpClientError, HttpClientRequest } from '@effect/platform'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { CatalogReading, findListedApp, WILDFLOWER_CATALOG_SOURCE } from '../index.ts'

const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)
const [medications] = bundledApps
const baseUrl = new URL('https://app-catalog.wildflowerhealth.io/')
const readFailure = new HttpClientError.RequestError({
  request: HttpClientRequest.get(baseUrl),
  reason: 'Transport',
})

describe('findListedApp', () => {
  it('finds the app in its catalog as read now, or in the bundled copy standing in', () => {
    const entry = { catalog: baseUrl.href, id: medications?.id ?? '' }
    expect([
      findListedApp([CatalogReading.Live({ baseUrl, apps: bundledApps })], entry),
      findListedApp([CatalogReading.Bundled({ baseUrl, apps: bundledApps, readFailure })], entry),
    ]).toEqual([Option.fromNullable(medications), Option.fromNullable(medications)])
  })

  it('finds nothing the catalog no longer lists, in a catalog not read, or in one unreadable', () => {
    const entry = { catalog: baseUrl.href, id: medications?.id ?? '' }
    expect([
      findListedApp([CatalogReading.Live({ baseUrl, apps: [] })], entry),
      findListedApp(
        [CatalogReading.Live({ baseUrl: new URL('https://other.example/'), apps: bundledApps })],
        entry
      ),
      findListedApp([CatalogReading.Unreadable({ baseUrl, readFailure })], entry),
    ]).toEqual([Option.none(), Option.none(), Option.none()])
  })
})
