import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Either, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  defaultAppsOf,
  HomeScreen,
  makeDefaultHomeScreen,
  HomeScreenText,
  makeHomeScreenResource,
  setUpHomeScreen,
  WILDFLOWER_CATALOG_SOURCE,
} from '../index.ts'
import {
  runAgainstServer,
  type SeenRequest,
  SERVER_ORIGIN,
  type StubAnswer,
} from '../test-server.test-helpers.ts'

// The catalog a Wildflower server answers, which the server embeds.
import serverCatalogJson from '../../../../host/wildflower-server/wildflower-server-rust/catalog/apps.json' with { type: 'json' }

const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)
const defaultApps = defaultAppsOf(bundledApps)
const defaultHomeScreen = makeDefaultHomeScreen(WILDFLOWER_CATALOG_SOURCE.baseUrl, defaultApps)

/** The stored resource a create of the default home screen answers with. */
const storedDefault = {
  ...makeHomeScreenResource(SERVER_ORIGIN, defaultHomeScreen),
  id: 'home',
  meta: { versionId: '1' },
}

/** A server with no catalog of its own that creates the home screen. */
const creatingTheHomeScreen = ({ method }: SeenRequest): StubAnswer =>
  method === 'POST' ? { status: 201, body: storedDefault } : { status: 404 }

/** What each request was, in order. */
const sent = (requests: readonly SeenRequest[]): readonly string[] =>
  requests.map(({ method, url }) => `${method} ${url.replace(SERVER_ORIGIN, '')}`)

describe('setUpHomeScreen', () => {
  it('writes the default home screen once, and registers no app', async () => {
    const { outcome, requests } = await runAgainstServer(
      setUpHomeScreen(WILDFLOWER_CATALOG_SOURCE),
      creatingTheHomeScreen
    )
    expect(
      Either.map(outcome, ({ _tag, storedHomeScreen: { id, versionId, text } }) => ({
        _tag,
        id,
        versionId,
        text,
      }))
    ).toEqual(
      Either.right({
        _tag: 'Created',
        id: 'home',
        versionId: '1',
        text: HomeScreenText.Readable({ homeScreen: defaultHomeScreen }),
      })
    )
    expect(sent(requests)).toEqual(['GET /apps', 'POST /Basic'])
  })

  it('puts the server’s own apps after Wildflower’s, each under the server’s catalog', async () => {
    const { requests } = await runAgainstServer(
      setUpHomeScreen(WILDFLOWER_CATALOG_SOURCE),
      (request) =>
        request.method === 'GET'
          ? { status: 200, body: serverCatalogJson }
          : creatingTheHomeScreen(request)
    )
    expect(requests.at(-1)?.body).toEqual(
      makeHomeScreenResource(
        SERVER_ORIGIN,
        HomeScreen.make([
          ...defaultHomeScreen.entries,
          HomeScreen.makeCatalogApp(
            { catalog: `${SERVER_ORIGIN}/`, id: serverCatalogJson[0]?.id ?? '' },
            Option.some('Wildflower Server Docs')
          ),
        ])
      )
    )
  })

  it('starts without the server’s own apps when its catalog can’t be read', async () => {
    const { outcome } = await runAgainstServer(
      setUpHomeScreen(WILDFLOWER_CATALOG_SOURCE),
      (request) => (request.method === 'GET' ? { status: 503 } : creatingTheHomeScreen(request))
    )
    expect(Either.map(outcome, ({ _tag }) => _tag)).toEqual(Either.right('Created'))
  })

  it('answers the home screen another tab made first, written by neither', async () => {
    const { outcome } = await runAgainstServer(
      setUpHomeScreen(WILDFLOWER_CATALOG_SOURCE),
      ({ method }) => (method === 'POST' ? { status: 200, body: storedDefault } : { status: 404 })
    )
    expect(Either.map(outcome, ({ _tag }) => _tag)).toEqual(Either.right('Found'))
  })

  it('starts with only Wildflower’s apps, from the copy this build carries', () => {
    expect(defaultApps.map(({ app }) => app.id)).toEqual(
      bundledApps
        .filter(({ publisher }) => publisher.id === AppCatalog.WILDFLOWER_HEALTH_PUBLISHER_ID)
        .filter(({ scopes }) => scopes?.includes('launch') === true)
        .map(({ id }) => id)
    )
  })
})
