import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Either, Option, ParseResult, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  defaultAppsOf,
  defaultHomeScreenOf,
  HomeScreenChangedElsewhere,
  homeScreenResourceOf,
  startNewHomeScreen,
  type StoredHomeScreen,
  WILDFLOWER_CATALOG_SOURCE,
} from '../index.ts'
import { runAgainstServer, SERVER_ORIGIN } from '../test-server.test-helpers.ts'

const defaultHomeScreen = defaultHomeScreenOf(
  WILDFLOWER_CATALOG_SOURCE.baseUrl,
  defaultAppsOf(
    Schema.decodeUnknownSync(AppCatalog.Catalog)(
      Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
    )
  )
)

/** A stored home screen whose text did not decode. */
const unreadable: StoredHomeScreen = {
  id: 'home',
  versionId: '6',
  homeScreen: Either.left(
    new ParseResult.ParseError({ issue: new ParseResult.Forbidden(Schema.String.ast, 1) })
  ),
}

describe('startNewHomeScreen', () => {
  it('replaces the unreadable home screen with the default one, over the version read, registering nothing', async () => {
    const { outcome, requests } = await runAgainstServer(
      startNewHomeScreen(unreadable, WILDFLOWER_CATALOG_SOURCE),
      () => ({
        status: 200,
        body: {
          ...homeScreenResourceOf(SERVER_ORIGIN, defaultHomeScreen),
          id: 'home',
          meta: { versionId: '7' },
        },
      })
    )
    expect(outcome).toEqual(
      Either.right({ id: 'home', versionId: '7', homeScreen: Either.right(defaultHomeScreen) })
    )
    expect(requests.map(({ method, url, headers }) => [method, url, headers['if-match']])).toEqual([
      ['PUT', `${SERVER_ORIGIN}/Basic/home`, 'W/"6"'],
    ])
  })

  it('replaces nothing changed elsewhere since it was read', async () => {
    const { outcome } = await runAgainstServer(
      startNewHomeScreen(unreadable, WILDFLOWER_CATALOG_SOURCE),
      () => ({ status: 412 })
    )
    expect(outcome).toEqual(Either.left(new HomeScreenChangedElsewhere()))
  })
})
