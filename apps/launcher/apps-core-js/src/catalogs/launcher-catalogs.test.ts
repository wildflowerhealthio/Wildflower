import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Either, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  CatalogReading,
  readLauncherCatalogs,
  readServerCatalog,
  WILDFLOWER_CATALOG_SOURCE,
} from '../index.ts'
import { runAgainstServer, SERVER_ORIGIN, type StubAnswer } from '../test-server.test-helpers.ts'

// The catalog a Wildflower server answers, which the server embeds.
import serverCatalogJson from '../../../../host/wildflower-server/wildflower-server-rust/catalog/apps.json' with { type: 'json' }

const serverApps = Schema.decodeUnknownSync(AppCatalog.Catalog, { onExcessProperty: 'error' })(
  serverCatalogJson
)
const publicApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)
const serverBaseUrl = new URL(`${SERVER_ORIGIN}/`)

describe('readServerCatalog', () => {
  it('should read the signed-in server’s catalog from GET [FHIR base]/apps, with no bearer', async () => {
    const { outcome, requests } = await runAgainstServer(readServerCatalog, () => ({
      status: 200,
      body: serverCatalogJson,
    }))
    expect(outcome).toEqual(
      Either.right(Option.some(CatalogReading.Live({ baseUrl: serverBaseUrl, apps: serverApps })))
    )
    expect(requests.map(({ method, url }) => [method, url])).toEqual([
      ['GET', `${SERVER_ORIGIN}/apps`],
    ])
    expect(requests[0]?.headers).not.toHaveProperty('authorization')
  })

  it.each([401, 403, 404])('should find no catalog on a server that answers %i', async (status) => {
    const { outcome } = await runAgainstServer(readServerCatalog, () => ({ status }))
    expect(outcome).toEqual(Either.right(Option.none()))
  })

  it.each<readonly [string, StubAnswer]>([
    ['fails', { status: 503 }],
    ['answers something else', { status: 200, text: '<!doctype html>' }],
  ])('should say the catalog can’t be read when the server %s', async (_how, answer) => {
    const { outcome } = await runAgainstServer(readServerCatalog, () => answer)
    expect(
      Either.map(
        outcome,
        Option.map(({ _tag }) => _tag)
      )
    ).toEqual(Either.right(Option.some('Unreadable')))
  })
})

describe('readLauncherCatalogs', () => {
  const readingsWhen = (
    serverAnswer: StubAnswer
  ): ReturnType<typeof runAgainstServer<readonly CatalogReading[], never>> =>
    runAgainstServer(readLauncherCatalogs, ({ url }) =>
      url === `${SERVER_ORIGIN}/apps`
        ? serverAnswer
        : { status: 200, body: Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson) }
    )
  const publicReading = CatalogReading.Live({
    baseUrl: WILDFLOWER_CATALOG_SOURCE.baseUrl,
    apps: publicApps,
  })

  it('should read the public catalog, then the server’s own', async () => {
    const { outcome } = await readingsWhen({ status: 200, body: serverCatalogJson })
    expect(outcome).toEqual(
      Either.right([
        publicReading,
        CatalogReading.Live({ baseUrl: serverBaseUrl, apps: serverApps }),
      ])
    )
  })

  it('should read the public catalog alone when the server publishes none', async () => {
    const { outcome } = await readingsWhen({ status: 404 })
    expect(outcome).toEqual(Either.right([publicReading]))
  })
})
