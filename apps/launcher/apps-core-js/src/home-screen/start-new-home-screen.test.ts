import { Either, Option, Schema } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  HomeScreen,
  HomeScreenChangedElsewhere,
  HomeScreenText,
  makeHomeScreenResource,
  SERVER_CATALOG_SOFTWARE_IDS,
  startNewHomeScreen,
  type StoredHomeScreen,
  storedHomeScreenOf,
} from '../index.ts'
import {
  serverCatalogJson,
  serverCatalogSetUpApps,
  stubServerCatalog,
} from '../set-up-apps/set-up-apps.test-helpers.ts'
import { runAgainstServer, SERVER_ORIGIN } from '../test-server.test-helpers.ts'

const firstHomeScreen = HomeScreen.make([
  HomeScreen.makeApp(SERVER_CATALOG_SOFTWARE_IDS.appCatalog),
  HomeScreen.makeApp(SERVER_CATALOG_SOFTWARE_IDS.serverDocs),
])

/** A request's JSON body, read as an object. */
const decodeJsonObject = Schema.decodeUnknownSync(
  Schema.Record({ key: Schema.String, value: Schema.Unknown })
)

/** A stored home screen whose text is damaged. */
const unreadable: StoredHomeScreen = Either.getOrThrow(
  storedHomeScreenOf({
    ...makeHomeScreenResource(SERVER_ORIGIN, firstHomeScreen),
    extension: [{ url: 'https://launcher.wildflowerhealth.io/home-screen', valueString: '{' }],
    id: 'home',
    meta: { versionId: '6' },
  })
)

const clinic: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: 'clinic',
  name: 'My clinic',
  subtitle: Option.none(),
  url: 'https://clinic.example/',
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('startNewHomeScreen', () => {
  it('replaces the unreadable home screen with the first one, over the version read', async () => {
    stubServerCatalog(() => Response.json(serverCatalogJson))
    const { outcome, requests } = await runAgainstServer(
      startNewHomeScreen(unreadable, serverCatalogSetUpApps),
      ({ body }) => ({
        status: 200,
        body: { ...decodeJsonObject(body), id: 'home', meta: { versionId: '7' } },
      })
    )
    expect(Either.map(outcome, ({ versionId, text }) => ({ versionId, text }))).toEqual(
      Either.right({
        versionId: '7',
        text: HomeScreenText.Readable({ homeScreen: firstHomeScreen }),
      })
    )
    expect(requests.map(({ method, url, headers }) => [method, url, headers['if-match']])).toEqual([
      ['PUT', `${SERVER_ORIGIN}/Basic/home`, 'W/"6"'],
    ])
  })

  it('replaces nothing changed elsewhere since it was read', async () => {
    stubServerCatalog(() => Response.json(serverCatalogJson))
    const { outcome } = await runAgainstServer(
      startNewHomeScreen(unreadable, serverCatalogSetUpApps),
      () => ({ status: 412 })
    )
    expect(outcome).toEqual(Either.left(new HomeScreenChangedElsewhere()))
  })

  it('keeps the bookmarks of a home screen an older launcher saved, after the first home screen’s apps', async () => {
    stubServerCatalog(() => Response.json(serverCatalogJson))
    const fromOlderLauncher: StoredHomeScreen = {
      ...unreadable,
      text: HomeScreenText.FromOlderLauncher({ version: 1, bookmarks: [clinic] }),
    }
    const { outcome } = await runAgainstServer(
      startNewHomeScreen(fromOlderLauncher, serverCatalogSetUpApps),
      ({ body }) => ({
        status: 200,
        body: { ...decodeJsonObject(body), id: 'home', meta: { versionId: '7' } },
      })
    )
    expect(Either.map(outcome, ({ text }) => text)).toEqual(
      Either.right(
        HomeScreenText.Readable({ homeScreen: HomeScreen.withBookmark(firstHomeScreen, clinic) })
      )
    )
  })

  it('resets a home screen it can show: its apps, bookmarks, kept-off apps and unknown entries give way to the first home screen', async () => {
    stubServerCatalog(() => Response.json(serverCatalogJson))
    const arranged: HomeScreen.Type = {
      entries: [
        HomeScreen.makeApp(SERVER_CATALOG_SOFTWARE_IDS.serverDocs),
        clinic,
        { type: 'unknown-entry', json: { type: 'folder', name: 'Later' } },
      ],
      keptOff: [SERVER_CATALOG_SOFTWARE_IDS.appCatalog, 'lab-results'],
    }
    const readable: StoredHomeScreen = Either.getOrThrow(
      storedHomeScreenOf({
        ...makeHomeScreenResource(SERVER_ORIGIN, arranged),
        id: 'home',
        meta: { versionId: '3' },
      })
    )
    const { outcome, requests } = await runAgainstServer(
      startNewHomeScreen(readable, serverCatalogSetUpApps),
      ({ body }) => ({
        status: 200,
        body: { ...decodeJsonObject(body), id: 'home', meta: { versionId: '4' } },
      })
    )
    expect([
      Either.map(outcome, ({ text }) => text),
      requests.map(({ method, url, headers }) => [method, url, headers['if-match']]),
    ]).toEqual([
      Either.right(HomeScreenText.Readable({ homeScreen: firstHomeScreen })),
      [['PUT', `${SERVER_ORIGIN}/Basic/home`, 'W/"3"']],
    ])
  })
})
