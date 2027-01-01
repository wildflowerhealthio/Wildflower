import { QueryClient } from '@tanstack/react-query'
import { Option } from 'effect'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import {
  advertisingEverything,
  listingClients,
  serverCatalogSetUpApps,
  servingNothingElse,
  stubServer,
  testRunAuthed,
} from '../stub-server.test-helpers.tsx'
import { readSetUpAppsUnlessServerNeedsUpdate, SET_UP_APPS_QUERY_KEY } from './set-up-apps-query.ts'

/** A server that advertises neither registration nor `$set-context`, but lists its clients. */
const needingAnUpdate = (request: { readonly method: string; readonly path: string }): Response =>
  listingClients(serverCatalogSetUpApps)(request).pipe(
    Option.getOrElse(() =>
      request.path === '/metadata'
        ? Response.json({ resourceType: 'CapabilityStatement', rest: [] })
        : Response.json({})
    )
  )

afterEach(() => {
  vi.unstubAllGlobals()
  window.sessionStorage.clear()
})

describe('readSetUpAppsUnlessServerNeedsUpdate', () => {
  test('reads the apps set up on a server that has what the launcher needs', async () => {
    const requests = stubServer((request) =>
      advertisingEverything(request).pipe(
        Option.orElse(() => listingClients(serverCatalogSetUpApps)(request)),
        Option.getOrElse(() => servingNothingElse(request))
      )
    )
    const queryClient = new QueryClient()

    await readSetUpAppsUnlessServerNeedsUpdate(queryClient, testRunAuthed)

    // Started, not waited on.
    await vi.waitFor(() => {
      expect(queryClient.getQueryData(SET_UP_APPS_QUERY_KEY)).toEqual(serverCatalogSetUpApps)
    })
    expect(requests.filter(({ path }) => path === '/authorization/clients').length).toBe(1)
  })

  test('reads nothing of the apps of a server that needs an update', async () => {
    const requests = stubServer(needingAnUpdate)
    const queryClient = new QueryClient()

    await readSetUpAppsUnlessServerNeedsUpdate(queryClient, testRunAuthed)

    expect([
      queryClient.getQueryData(SET_UP_APPS_QUERY_KEY),
      requests.map(({ path }) => path).toSorted(),
    ]).toEqual([undefined, ['/.well-known/smart-configuration', '/metadata']])
  })
})
