import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Either, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  defaultAppsOf,
  makeDefaultHomeScreen,
  HomeScreenChangedElsewhere,
  HomeScreenText,
  makeHomeScreenResource,
  startNewHomeScreen,
  type StoredHomeScreen,
  storedHomeScreenOf,
  WILDFLOWER_CATALOG_SOURCE,
} from '../index.ts'
import { runAgainstServer, SERVER_ORIGIN } from '../test-server.test-helpers.ts'

const defaultHomeScreen = makeDefaultHomeScreen(
  WILDFLOWER_CATALOG_SOURCE.baseUrl,
  defaultAppsOf(
    Schema.decodeUnknownSync(AppCatalog.Catalog)(
      Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
    )
  )
)

/** A stored home screen whose text is damaged. */
const unreadable: StoredHomeScreen = Either.getOrThrow(
  storedHomeScreenOf({
    ...makeHomeScreenResource(SERVER_ORIGIN, defaultHomeScreen),
    extension: [{ url: 'https://launcher.wildflowerhealth.io/home-screen', valueString: '{' }],
    id: 'home',
    meta: { versionId: '6' },
  })
)

describe('startNewHomeScreen', () => {
  it('replaces the unreadable home screen with the default one, over the version read, registering nothing', async () => {
    const { outcome, requests } = await runAgainstServer(
      startNewHomeScreen(unreadable, WILDFLOWER_CATALOG_SOURCE),
      ({ method }) =>
        method === 'PUT'
          ? {
              status: 200,
              body: {
                ...makeHomeScreenResource(SERVER_ORIGIN, defaultHomeScreen),
                id: 'home',
                meta: { versionId: '7' },
              },
            }
          : { status: 404 }
    )
    expect(Either.map(outcome, ({ versionId, text }) => ({ versionId, text }))).toEqual(
      Either.right({
        versionId: '7',
        text: HomeScreenText.Readable({ homeScreen: defaultHomeScreen }),
      })
    )
    expect(requests.map(({ method, url, headers }) => [method, url, headers['if-match']])).toEqual([
      ['GET', `${SERVER_ORIGIN}/apps`, undefined],
      ['PUT', `${SERVER_ORIGIN}/Basic/home`, 'W/"6"'],
    ])
  })

  it('replaces nothing changed elsewhere since it was read', async () => {
    const { outcome } = await runAgainstServer(
      startNewHomeScreen(unreadable, WILDFLOWER_CATALOG_SOURCE),
      ({ method }) => ({ status: method === 'PUT' ? 412 : 404 })
    )
    expect(outcome).toEqual(Either.left(new HomeScreenChangedElsewhere()))
  })
})
