import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Either, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { EndpointMissing } from '../http-api-definition/index.ts'
import {
  defaultAppsOf,
  defaultHomeScreenOf,
  HomeScreenCreation,
  homeScreenResourceOf,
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
const defaultHomeScreen = defaultHomeScreenOf(WILDFLOWER_CATALOG_SOURCE.baseUrl, defaultApps)

/** The stored resource a create of the default home screen answers with. */
const storedDefault = {
  ...homeScreenResourceOf(SERVER_ORIGIN, defaultHomeScreen),
  id: 'home',
  meta: { versionId: '1' },
}

/** A server that registers every client (`200`, as seeded clients answer) and creates the home screen. */
const registeringEvery = ({ method, url }: SeenRequest): StubAnswer =>
  method === 'POST' && url.endsWith('/Basic')
    ? { status: 201, body: storedDefault }
    : { status: 200, body: { software_id: 'x' } }

/** The `client_id` a registration's body names. */
const clientIdOf = (body: unknown): Option.Option<string> =>
  Schema.decodeUnknownOption(Schema.Struct({ client_id: Schema.String }))(body).pipe(
    Option.map(({ client_id: clientId }) => clientId)
  )

/** What each request was, in order. */
const sent = (requests: readonly SeenRequest[]): readonly string[] =>
  requests.map(({ method, url }) => `${method} ${url.replace(SERVER_ORIGIN, '')}`)

describe('setUpHomeScreen', () => {
  it('registers each default app as Add does, in order, then writes the default home screen once', async () => {
    const { outcome, requests } = await runAgainstServer(
      setUpHomeScreen(WILDFLOWER_CATALOG_SOURCE),
      registeringEvery
    )
    expect(outcome).toEqual(
      Either.right(
        HomeScreenCreation.Created({
          storedHomeScreen: {
            id: 'home',
            versionId: '1',
            homeScreen: Either.right(defaultHomeScreen),
          },
        })
      )
    )
    expect(sent(requests)).toEqual([
      ...defaultApps.map(() => 'POST /authorization/register'),
      'POST /Basic',
    ])
    expect(requests.slice(0, -1).map(({ body }) => body)).toEqual(
      defaultApps.map(({ clientMetadata }) => ({
        ...clientMetadata,
        scope: Option.getOrUndefined(clientMetadata.scope),
      }))
    )
  })

  it('passes over an app the server won’t register, and still writes the home screen', async () => {
    const [refusedApp] = defaultApps
    const { outcome, requests } = await runAgainstServer(
      setUpHomeScreen(WILDFLOWER_CATALOG_SOURCE),
      (request) => {
        return Option.contains(clientIdOf(request.body), refusedApp?.clientMetadata.client_id ?? '')
          ? { status: 400, body: { error: 'invalid_client_metadata' } }
          : registeringEvery(request)
      }
    )
    expect(Either.isRight(outcome)).toBe(true)
    expect(sent(requests).at(-1)).toBe('POST /Basic')
    expect(requests.length).toBe(defaultApps.length + 1)
  })

  it('answers the home screen another tab made first, written by neither', async () => {
    const { outcome } = await runAgainstServer(
      setUpHomeScreen(WILDFLOWER_CATALOG_SOURCE),
      (request) =>
        request.url.endsWith('/Basic')
          ? { status: 200, body: storedDefault }
          : registeringEvery(request)
    )
    expect(Either.map(outcome, ({ _tag }) => _tag)).toEqual(Either.right('Found'))
  })

  it('writes nothing to a server with no registration endpoint, failing as too old', async () => {
    const { outcome, requests } = await runAgainstServer(
      setUpHomeScreen(WILDFLOWER_CATALOG_SOURCE),
      () => ({
        status: 404,
        text: 'Not Found',
      })
    )
    expect(outcome).toEqual(Either.left(new EndpointMissing()))
    expect(sent(requests)).toEqual(['POST /authorization/register'])
  })
})
