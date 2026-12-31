import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Either, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  defaultAppsOf,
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

/** A server that creates the home screen. */
const creatingTheHomeScreen = (): StubAnswer => ({ status: 201, body: storedDefault })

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
    expect(sent(requests)).toEqual(['POST /Basic'])
  })

  it('answers the home screen another tab made first, written by neither', async () => {
    const { outcome } = await runAgainstServer(setUpHomeScreen(WILDFLOWER_CATALOG_SOURCE), () => ({
      status: 200,
      body: storedDefault,
    }))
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
