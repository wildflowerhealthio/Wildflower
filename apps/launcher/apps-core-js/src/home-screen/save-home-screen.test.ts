import { Either, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  HomeScreen,
  HomeScreenChangedElsewhere,
  HomeScreenText,
  makeHomeScreenResource,
  saveHomeScreen,
  type StoredHomeScreen,
  storedHomeScreenOf,
} from '../index.ts'
import { runAgainstServer, type SeenRequest, SERVER_ORIGIN } from '../test-server.test-helpers.ts'

const medications = HomeScreen.makeCatalogApp(
  {
    catalog: 'https://app-catalog.wildflowerhealth.io/',
    id: '51a557fd-12cb-427b-8136-5150f6ae5628',
  },
  Option.none()
)
const plots = HomeScreen.makeCatalogApp(
  { catalog: medications.catalog, id: 'a5ad037f-9814-4ffc-b8d3-9ef3ca0d0e0a' },
  Option.none()
)

const before = HomeScreen.make([medications])
const after = HomeScreen.make([medications, plots])

/** The resource that keeps `homeScreen`, as the server stores it as `id` at `versionId`. */
const storedResource = (
  id: string,
  versionId: string,
  homeScreen: HomeScreen.Type
): Record<string, unknown> => ({
  ...makeHomeScreenResource(SERVER_ORIGIN, homeScreen),
  id,
  meta: { versionId },
})

/** The home screen stored as resource `home` at version `3`, with a field another app put there. */
const storedBefore: StoredHomeScreen = Either.getOrThrow(
  storedHomeScreenOf({
    ...storedResource('home', '3', before),
    text: { status: 'generated', div: '<div>Home screen</div>' },
  })
)

/** What a saved home screen holds, by id, version and text. */
const savedOf = (outcome: Either.Either<StoredHomeScreen, unknown>): unknown =>
  Either.map(outcome, ({ id, versionId, text }) => ({ id, versionId, text }))

/** Every write among `requests`: each carries `If-Match`, or names none to create. */
const writesOf = (requests: readonly SeenRequest[]): readonly unknown[] =>
  requests
    .filter(({ method }) => method !== 'GET')
    .map(({ method, url, headers }) => ({
      method,
      path: new URL(url).pathname,
      ifMatch: headers['if-match'],
      ifNoneExist: headers['if-none-exist'] === undefined ? undefined : 'sent',
    }))

describe('saveHomeScreen over a stored home screen', () => {
  it('puts the resource back as read with only the text changed, If-Match built from the version read', async () => {
    const { outcome, requests } = await runAgainstServer(
      saveHomeScreen(Option.some(storedBefore), after),
      () => ({ status: 200, body: storedResource('home', '4', after) })
    )
    expect(savedOf(outcome)).toEqual(
      Either.right({
        id: 'home',
        versionId: '4',
        text: HomeScreenText.Readable({ homeScreen: after }),
      })
    )
    expect(
      requests.map(({ method, url, headers, contentType, body }) => ({
        method,
        url,
        ifMatch: headers['if-match'],
        contentType,
        body,
      }))
    ).toEqual([
      {
        method: 'PUT',
        url: `${SERVER_ORIGIN}/Basic/home`,
        ifMatch: 'W/"3"',
        contentType: 'application/fhir+json',
        body: {
          ...storedBefore.resource,
          extension: makeHomeScreenResource(SERVER_ORIGIN, after)['extension'],
        },
      },
    ])
  })

  it('saves nothing over a later version: 412 is a change made elsewhere, with a body or without', async () => {
    const outcomes = await Promise.all(
      [{ resourceType: 'OperationOutcome', issue: [] }, undefined].map((body) =>
        runAgainstServer(saveHomeScreen(Option.some(storedBefore), after), () => ({
          status: 412,
          body,
        }))
      )
    )
    expect(outcomes.map(({ outcome }) => outcome)).toEqual([
      Either.left(new HomeScreenChangedElsewhere()),
      Either.left(new HomeScreenChangedElsewhere()),
    ])
  })

  it('reads the home screen again when the write answers no stored resource', async () => {
    const { outcome, requests } = await runAgainstServer(
      saveHomeScreen(Option.some(storedBefore), after),
      ({ method }) =>
        method === 'PUT'
          ? { status: 200 }
          : {
              status: 200,
              body: {
                resourceType: 'Bundle',
                entry: [{ resource: storedResource('home', '4', after) }],
              },
            }
    )
    expect(savedOf(outcome)).toEqual(
      Either.right({
        id: 'home',
        versionId: '4',
        text: HomeScreenText.Readable({ homeScreen: after }),
      })
    )
    expect(requests.map(({ method }) => method)).toEqual(['PUT', 'GET'])
  })
})

describe('saveHomeScreen with none stored', () => {
  it('posts the resource with If-None-Exist naming the home screen’s search', async () => {
    const { outcome, requests } = await runAgainstServer(
      saveHomeScreen(Option.none(), after),
      () => ({
        status: 201,
        body: storedResource('new-home', '1', after),
      })
    )
    expect(savedOf(outcome)).toEqual(
      Either.right({
        id: 'new-home',
        versionId: '1',
        text: HomeScreenText.Readable({ homeScreen: after }),
      })
    )
    expect(
      requests.map(({ method, url, headers, contentType, body }) => ({
        method,
        url,
        ifNoneExist: Object.fromEntries(new URLSearchParams(headers['if-none-exist'])),
        contentType,
        body,
      }))
    ).toEqual([
      {
        method: 'POST',
        url: `${SERVER_ORIGIN}/Basic`,
        ifNoneExist: {
          code: 'https://launcher.wildflowerhealth.io|home-screen',
          subject: 'https://ruth.wildflower.example/Person/owner',
        },
        contentType: 'application/fhir+json',
        body: makeHomeScreenResource(SERVER_ORIGIN, after),
      },
    ])
  })

  it('saves nothing when the server answers with one made elsewhere (200)', async () => {
    const { outcome } = await runAgainstServer(saveHomeScreen(Option.none(), after), () => ({
      status: 200,
      body: storedResource('other-home', '2', before),
    }))
    expect(outcome).toEqual(Either.left(new HomeScreenChangedElsewhere()))
  })
})

describe('every write the launcher makes', () => {
  it('carries If-Match, or If-None-Exist when it creates', async () => {
    const [update, create] = await Promise.all([
      runAgainstServer(saveHomeScreen(Option.some(storedBefore), after), () => ({
        status: 200,
        body: storedResource('home', '4', after),
      })),
      runAgainstServer(saveHomeScreen(Option.none(), after), () => ({
        status: 201,
        body: storedResource('home', '1', after),
      })),
    ])
    expect([...writesOf(update?.requests ?? []), ...writesOf(create?.requests ?? [])]).toEqual([
      { method: 'PUT', path: '/Basic/home', ifMatch: 'W/"3"', ifNoneExist: undefined },
      { method: 'POST', path: '/Basic', ifMatch: undefined, ifNoneExist: 'sent' },
    ])
  })
})
