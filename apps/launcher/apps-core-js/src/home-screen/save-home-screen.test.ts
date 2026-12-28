import { Either, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  HomeScreen,
  HomeScreenChangedElsewhere,
  homeScreenResourceOf,
  saveHomeScreen,
  type StoredHomeScreen,
} from '../index.ts'
import { runAgainstServer, SERVER_ORIGIN } from '../test-server.test-helpers.ts'

const medications: HomeScreen.CatalogApp = {
  type: 'catalog-app',
  catalog: 'https://app-catalog.wildflowerhealth.io/',
  id: '51a557fd-12cb-427b-8136-5150f6ae5628',
}
const plots: HomeScreen.CatalogApp = { ...medications, id: 'a5ad037f-9814-4ffc-b8d3-9ef3ca0d0e0a' }

const before = HomeScreen.make([medications])
const after = HomeScreen.make([medications, plots])

/** The home screen stored as resource `home` at version `3`, as last read. */
const storedBefore: StoredHomeScreen = {
  id: 'home',
  versionId: '3',
  homeScreen: Either.right(before),
}

/** The resource that keeps `homeScreen`, as the server stores it as `id` at `versionId`. */
const storedResource = (id: string, versionId: string, homeScreen: HomeScreen.Type): object => ({
  ...homeScreenResourceOf(SERVER_ORIGIN, homeScreen),
  id,
  meta: { versionId },
})

describe('saveHomeScreen over a stored home screen', () => {
  it('puts the whole resource at its id, If-Match built from the version read', async () => {
    const { outcome, requests } = await runAgainstServer(
      saveHomeScreen(Option.some(storedBefore), after),
      () => ({ status: 200, body: storedResource('home', '4', after) })
    )
    expect(outcome).toEqual(
      Either.right({ id: 'home', versionId: '4', homeScreen: Either.right(after) })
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
        body: { ...homeScreenResourceOf(SERVER_ORIGIN, after), id: 'home' },
      },
    ])
  })

  it('saves nothing over a later version: 412 is a change made elsewhere', async () => {
    const { outcome, requests } = await runAgainstServer(
      saveHomeScreen(Option.some(storedBefore), after),
      () => ({
        status: 412,
        body: {
          resourceType: 'OperationOutcome',
          issue: [{ severity: 'error', code: 'conflict' }],
        },
      })
    )
    expect(outcome).toEqual(Either.left(new HomeScreenChangedElsewhere()))
    expect(requests.length).toBe(1)
  })

  it('reads a 412 with no body the same way', async () => {
    const { outcome } = await runAgainstServer(
      saveHomeScreen(Option.some(storedBefore), after),
      () => ({
        status: 412,
      })
    )
    expect(outcome).toEqual(Either.left(new HomeScreenChangedElsewhere()))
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
    expect(outcome).toEqual(
      Either.right({ id: 'new-home', versionId: '1', homeScreen: Either.right(after) })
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
        body: homeScreenResourceOf(SERVER_ORIGIN, after),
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
