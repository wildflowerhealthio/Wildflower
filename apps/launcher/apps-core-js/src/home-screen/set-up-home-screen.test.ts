import { Either, Schema } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  HomeScreen,
  HomeScreenText,
  makeHomeScreenResource,
  SERVER_CATALOG_SOFTWARE_IDS,
  setUpHomeScreen,
} from '../index.ts'
import {
  serverCatalogJson,
  serverCatalogSetUpApps,
  stubServerCatalog,
} from '../set-up-apps/set-up-apps.test-helpers.ts'
import {
  runAgainstServer,
  type SeenRequest,
  SERVER_ORIGIN,
  type StubAnswer,
} from '../test-server.test-helpers.ts'

/** A request's JSON body, read as an object. */
const decodeJsonObject = Schema.decodeUnknownSync(
  Schema.Record({ key: Schema.String, value: Schema.Unknown })
)

/** The first home screen of a new server: the two apps of its own catalog, both set up. */
const firstHomeScreen = HomeScreen.make([
  HomeScreen.makeApp(SERVER_CATALOG_SOFTWARE_IDS.appCatalog),
  HomeScreen.makeApp(SERVER_CATALOG_SOFTWARE_IDS.serverDocs),
])

/** The stored resource a create of `homeScreen` answers with. */
const storedAs = (homeScreen: HomeScreen.Type): object => ({
  ...makeHomeScreenResource(SERVER_ORIGIN, homeScreen),
  id: 'home',
  meta: { versionId: '1' },
})

/** A server that creates the home screen it is sent. */
const creatingTheHomeScreen = ({ body }: SeenRequest): StubAnswer => ({
  status: 201,
  body: { ...decodeJsonObject(body), id: 'home', meta: { versionId: '1' } },
})

/** What each request was, in order. */
const sent = (requests: readonly SeenRequest[]): readonly string[] =>
  requests.map(({ method, url }) => `${method} ${url.replace(SERVER_ORIGIN, '')}`)

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('setUpHomeScreen', () => {
  it('writes the set-up apps the server’s own catalog lists, in its order, once', async () => {
    const catalogRequests = stubServerCatalog(() => Response.json(serverCatalogJson))
    const { outcome, requests } = await runAgainstServer(
      setUpHomeScreen(serverCatalogSetUpApps.toReversed()),
      creatingTheHomeScreen
    )
    expect(Either.map(outcome, ({ _tag, storedHomeScreen: { text } }) => ({ _tag, text }))).toEqual(
      Either.right({
        _tag: 'Created',
        text: HomeScreenText.Readable({ homeScreen: firstHomeScreen }),
      })
    )
    expect([sent(requests), catalogRequests.map(({ url }) => url)]).toEqual([
      ['POST /Basic'],
      [`${SERVER_ORIGIN}/apps`],
    ])
  })

  it('leaves off an app the catalog lists that isn’t set up', async () => {
    stubServerCatalog(() => Response.json(serverCatalogJson))
    const { outcome } = await runAgainstServer(
      setUpHomeScreen(
        serverCatalogSetUpApps.filter(
          ({ softwareId }) => softwareId === SERVER_CATALOG_SOFTWARE_IDS.serverDocs
        )
      ),
      creatingTheHomeScreen
    )
    expect(Either.map(outcome, ({ storedHomeScreen: { text } }) => text)).toEqual(
      Either.right(
        HomeScreenText.Readable({
          homeScreen: HomeScreen.make([HomeScreen.makeApp(SERVER_CATALOG_SOFTWARE_IDS.serverDocs)]),
        })
      )
    )
  })

  it('answers the home screen another tab made first, written by neither', async () => {
    stubServerCatalog(() => Response.json(serverCatalogJson))
    const { outcome } = await runAgainstServer(setUpHomeScreen(serverCatalogSetUpApps), () => ({
      status: 200,
      body: storedAs(firstHomeScreen),
    }))
    expect(Either.map(outcome, ({ _tag }) => _tag)).toEqual(Either.right('Found'))
  })

  it('writes nothing when the server’s catalog can’t be read', async () => {
    stubServerCatalog(() => new Response('Bad Gateway', { status: 502 }))
    const { outcome, requests } = await runAgainstServer(
      setUpHomeScreen(serverCatalogSetUpApps),
      creatingTheHomeScreen
    )
    expect([Either.isLeft(outcome), sent(requests)]).toEqual([true, []])
  })
})
