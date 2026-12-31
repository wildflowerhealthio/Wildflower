import { HttpClient, HttpClientError, HttpClientResponse } from '@effect/platform'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Array, Effect, Layer, Option, Schema } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  CatalogReading,
  type CatalogSource,
  WILDFLOWER_CATALOG_SOURCE,
  catalogTransport,
  readCatalog,
} from '../index.ts'

/** The apps of the catalog this build carries, split to stand for two catalogs. */
const [firstApps, secondApps] = Array.splitAt(
  Schema.decodeUnknownSync(AppCatalog.Catalog)(
    Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
  ),
  3
)

const publicCatalog: CatalogSource = {
  baseUrl: new URL('https://catalog.example/'),
  bundledCatalogJson: Option.some(secondApps),
}

const serverCatalog: CatalogSource = {
  baseUrl: new URL('https://server.example/'),
  bundledCatalogJson: Option.none(),
}

/**
 * An `HttpClient` answering each URL of `answers` with its response, and
 * failing as a network error, as offline, for any other.
 */
const answering = (
  answers: Readonly<Record<string, () => Response>>
): Layer.Layer<HttpClient.HttpClient> =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      const answer = answers[request.url]
      return answer === undefined
        ? Effect.fail(
            new HttpClientError.RequestError({ request, reason: 'Transport', cause: 'offline' })
          )
        : Effect.succeed(HttpClientResponse.fromWeb(request, answer()))
    })
  )

const jsonResponse = (body: unknown): Response => Response.json(body)

const readAgainst = (
  catalogSources: readonly CatalogSource[],
  transport: Layer.Layer<HttpClient.HttpClient>
): Promise<readonly CatalogReading[]> =>
  Effect.runPromise(Effect.forEach(catalogSources, readCatalog).pipe(Effect.provide(transport)))

/** What the page shows of a reading: which kind it is, of which catalog, and its apps. */
interface ShownReading {
  readonly tag: CatalogReading['_tag']
  readonly baseUrl: string
  readonly apps: AppCatalog.Catalog
}

const shownOf = (readings: readonly CatalogReading[]): readonly ShownReading[] =>
  readings.map((reading) => ({
    tag: reading._tag,
    baseUrl: reading.baseUrl.href,
    apps: CatalogReading.$match(reading, {
      Live: ({ apps }) => apps,
      Bundled: ({ apps }) => apps,
      Unreadable: () => [],
    }),
  }))

describe('readCatalog', () => {
  it('should read a catalog live, from GET [base]apps', async () => {
    const readings = await readAgainst(
      [serverCatalog, publicCatalog],
      answering({
        'https://server.example/apps': () => jsonResponse(firstApps),
        'https://catalog.example/apps': () => jsonResponse(secondApps),
      })
    )
    expect(shownOf(readings)).toEqual([
      { tag: 'Live', baseUrl: 'https://server.example/', apps: firstApps },
      { tag: 'Live', baseUrl: 'https://catalog.example/', apps: secondApps },
    ])
  })

  it('should read a catalog with no bundled copy as unreadable when it cannot be reached', async () => {
    const readings = await readAgainst(
      [serverCatalog, publicCatalog],
      answering({ 'https://catalog.example/apps': () => jsonResponse(secondApps) })
    )
    expect(shownOf(readings)).toEqual([
      { tag: 'Unreadable', baseUrl: 'https://server.example/', apps: [] },
      { tag: 'Live', baseUrl: 'https://catalog.example/', apps: secondApps },
    ])
  })

  it('should show the bundled copy of a catalog that cannot be reached, when there is one', async () => {
    const readings = await readAgainst([serverCatalog, publicCatalog], answering({}))
    expect(shownOf(readings)).toEqual([
      { tag: 'Unreadable', baseUrl: 'https://server.example/', apps: [] },
      { tag: 'Bundled', baseUrl: 'https://catalog.example/', apps: secondApps },
    ])
  })

  it.each([
    ['a 404', () => new Response('Not Found', { status: 404 })],
    ['a body that is not JSON', () => new Response('<!doctype html>', { status: 200 })],
    ['JSON that is not a catalog', () => jsonResponse([{ name: 'No id or launchUrl' }])],
    ['a catalog listing one id twice', () => jsonResponse([...firstApps, ...firstApps])],
  ])('should fall back when the catalog answers %s', async (_answer, answer) => {
    const readings = await readAgainst(
      [serverCatalog, publicCatalog],
      answering({
        'https://server.example/apps': answer,
        'https://catalog.example/apps': answer,
      })
    )
    expect(shownOf(readings)).toEqual([
      { tag: 'Unreadable', baseUrl: 'https://server.example/', apps: [] },
      { tag: 'Bundled', baseUrl: 'https://catalog.example/', apps: secondApps },
    ])
  })

  it('should read a catalog as unreadable when its bundled copy does not decode', async () => {
    const catalogWithBrokenCopy: CatalogSource = {
      baseUrl: new URL('https://broken.example/'),
      bundledCatalogJson: Option.some([{ name: 'No id or launchUrl' }]),
    }
    const readings = await readAgainst([catalogWithBrokenCopy, publicCatalog], answering({}))
    expect(shownOf(readings)).toEqual([
      { tag: 'Unreadable', baseUrl: 'https://broken.example/', apps: [] },
      { tag: 'Bundled', baseUrl: 'https://catalog.example/', apps: secondApps },
    ])
    expect(readings[0]).toMatchObject({ readFailure: { _tag: 'RequestError' } })
  })

  it('should keep why the catalog could not be read', async () => {
    const [reading] = await readAgainst(
      [serverCatalog],
      answering({ 'https://server.example/apps': () => new Response('', { status: 503 }) })
    )
    expect(reading).toMatchObject({
      _tag: 'Unreadable',
      readFailure: { _tag: 'ResponseError', reason: 'StatusCode', response: { status: 503 } },
    })
  })
})

describe('catalogTransport', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('should fetch a catalog as a CORS simple request: a GET with no credentials and no headers', async () => {
    const fetchSpy = vi.fn<typeof fetch>(() => Promise.resolve(jsonResponse(firstApps)))
    vi.stubGlobal('fetch', fetchSpy)
    await readAgainst([serverCatalog], catalogTransport)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0] ?? []
    // No header at all, so none outside the CORS safelist: no `authorization`,
    // and none of Effect's trace propagation (`traceparent`, `b3`), any of which
    // would send a preflight a static catalog host refuses.
    expect({
      url,
      method: init?.method,
      credentials: init?.credentials,
      headerNames: [...new Headers(init?.headers).keys()],
    }).toEqual({
      url: new URL('https://server.example/apps'),
      method: 'GET',
      credentials: 'omit',
      headerNames: [],
    })
  })
})
