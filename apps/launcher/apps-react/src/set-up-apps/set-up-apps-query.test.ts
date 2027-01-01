import { QueryClient } from '@tanstack/react-query'
import { Duration, Option } from 'effect'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import {
  advertisingEverything,
  listingClients,
  serverCatalogSetUpApps,
  servingNothingElse,
  stubServer,
  testRunAuthed,
} from '../stub-server.test-helpers.tsx'
import {
  FIRST_READ_WAIT,
  readSetUpAppsWaitingTheFirstTime,
  readSetUpAppsUnlessServerNeedsUpdate,
  SET_UP_APPS_QUERY_KEY,
  setUpAppsQueryOptions,
} from './set-up-apps-query.ts'

/** A server that advertises neither registration nor `$set-context`, but lists its clients. */
const needingAnUpdate = (request: { readonly method: string; readonly path: string }): Response =>
  listingClients(serverCatalogSetUpApps)(request).pipe(
    Option.getOrElse(() =>
      request.path === '/metadata'
        ? Response.json({ resourceType: 'CapabilityStatement', rest: [] })
        : Response.json({})
    )
  )

/** A server that never answers. */
const stubSilentServer = (): void => {
  vi.stubGlobal('fetch', () => new Promise<Response>(() => undefined))
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  window.sessionStorage.clear()
})

describe('setUpAppsQueryOptions', () => {
  test.each([
    { status: 401, error: 'Unauthorized', reads: 1 },
    { status: 502, error: 'BadGateway', reads: 2 },
  ])('a read answered $status is sent $reads time(s)', async ({ status, error, reads }) => {
    const requests = stubServer(() => Response.json({ error }, { status }))

    await expect(
      new QueryClient().query({ ...setUpAppsQueryOptions(testRunAuthed), retryDelay: 0 })
    ).rejects.toBeDefined()

    expect(requests.length).toBe(reads)
  })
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

    expect(queryClient.getQueryData(SET_UP_APPS_QUERY_KEY)).toEqual(serverCatalogSetUpApps)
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

describe('readSetUpAppsWaitingTheFirstTime', () => {
  test('waits for the first read of the apps, so Home arrives with its tiles', async () => {
    stubServer((request) =>
      advertisingEverything(request).pipe(
        Option.orElse(() => listingClients(serverCatalogSetUpApps)(request)),
        Option.getOrElse(() => servingNothingElse(request))
      )
    )
    const queryClient = new QueryClient()

    await readSetUpAppsWaitingTheFirstTime(queryClient, testRunAuthed)

    expect(queryClient.getQueryData(SET_UP_APPS_QUERY_KEY)).toEqual(serverCatalogSetUpApps)
  })

  test('waits no longer than a server that needs an update takes to say so', async () => {
    vi.useFakeTimers()
    stubServer(needingAnUpdate)
    const waited = vi.fn()

    void readSetUpAppsWaitingTheFirstTime(new QueryClient(), testRunAuthed).then(waited)

    await vi.advanceTimersByTimeAsync(Duration.toMillis(FIRST_READ_WAIT) - 1)
    expect(waited).toHaveBeenCalledOnce()
  })

  test('stops waiting on a slow first read, so Home says it is reading', async () => {
    vi.useFakeTimers()
    stubSilentServer()
    const waited = vi.fn()

    void readSetUpAppsWaitingTheFirstTime(new QueryClient(), testRunAuthed).then(waited)

    await vi.advanceTimersByTimeAsync(Duration.toMillis(FIRST_READ_WAIT) - 1)
    expect(waited).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(waited).toHaveBeenCalledOnce()
  })

  test('does not wait once the apps have been read: a later visit shows those', async () => {
    vi.useFakeTimers()
    stubSilentServer()
    const queryClient = new QueryClient()
    queryClient.setQueryData(SET_UP_APPS_QUERY_KEY, serverCatalogSetUpApps)
    const waited = vi.fn()

    void readSetUpAppsWaitingTheFirstTime(queryClient, testRunAuthed).then(waited)

    await vi.advanceTimersByTimeAsync(0)
    expect(waited).toHaveBeenCalledOnce()
  })

  test('does not wait once a read has failed', async () => {
    stubServer(() => Response.json({ error: 'Unauthorized' }, { status: 401 }))
    const queryClient = new QueryClient()
    queryClient.setQueryData(['server-support'], true)
    await readSetUpAppsWaitingTheFirstTime(queryClient, testRunAuthed)
    vi.useFakeTimers()
    stubSilentServer()
    const waited = vi.fn()

    void readSetUpAppsWaitingTheFirstTime(queryClient, testRunAuthed).then(waited)

    await vi.advanceTimersByTimeAsync(0)
    expect(waited).toHaveBeenCalledOnce()
  })
})
