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

  test('reads the apps without waiting to hear what the server advertises', async () => {
    const requests = stubServer((request) =>
      request.path === '/metadata'
        ? new Promise<Response>(() => undefined)
        : advertisingEverything(request).pipe(
            Option.orElse(() => listingClients(serverCatalogSetUpApps)(request)),
            Option.getOrElse(() => servingNothingElse(request))
          )
    )
    const queryClient = new QueryClient()

    void readSetUpAppsUnlessServerNeedsUpdate(queryClient, testRunAuthed)

    await vi.waitFor(() => {
      expect(queryClient.getQueryData(SET_UP_APPS_QUERY_KEY)).toEqual(serverCatalogSetUpApps)
    })
    expect(requests.filter(({ path }) => path === '/metadata').length).toBe(1)
  })

  test('reads nothing of the apps of a server known to need an update', async () => {
    const requests = stubServer(needingAnUpdate)
    const queryClient = new QueryClient()
    queryClient.setQueryData(['server-support'], false)

    await readSetUpAppsUnlessServerNeedsUpdate(queryClient, testRunAuthed)

    expect(requests).toEqual([])
  })

  test('stops reading the apps of a server found to need an update, trying a failed read no more', async () => {
    vi.useFakeTimers()
    const requests = stubServer((request) => {
      if (request.path === '/authorization/clients')
        return new Response('Bad Gateway', { status: 502 })
      if (request.path !== '/metadata') return needingAnUpdate(request)
      // Answered once the failed read waits to be tried again.
      return new Promise((resolve) => {
        setTimeout(() => {
          resolve(needingAnUpdate(request))
        }, 500)
      })
    })
    const queryClient = new QueryClient()

    const finished = vi.fn()
    void readSetUpAppsUnlessServerNeedsUpdate(queryClient, testRunAuthed).then(finished)

    await vi.advanceTimersByTimeAsync(500)
    expect(finished).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(10_000)
    expect([
      requests.filter(({ path }) => path === '/authorization/clients').length,
      queryClient.getQueryState(SET_UP_APPS_QUERY_KEY)?.error,
    ]).toEqual([1, null])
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
    queryClient.setQueryData(['server-support'], true)
    queryClient.setQueryData(SET_UP_APPS_QUERY_KEY, serverCatalogSetUpApps)
    const waited = vi.fn()

    void readSetUpAppsWaitingTheFirstTime(queryClient, testRunAuthed).then(waited)

    await vi.advanceTimersByTimeAsync(0)
    expect(waited).toHaveBeenCalledOnce()
  })

  test('waits though another page has read the apps, until what the server advertises has answered', async () => {
    vi.useFakeTimers()
    stubServer((request) => {
      const answer = advertisingEverything(request).pipe(
        Option.orElse(() => listingClients(serverCatalogSetUpApps)(request)),
        Option.getOrElse(() => servingNothingElse(request))
      )
      if (request.path !== '/metadata') return answer
      return new Promise((resolve) => {
        setTimeout(() => {
          resolve(answer)
        }, 500)
      })
    })
    const queryClient = new QueryClient()
    queryClient.setQueryData(SET_UP_APPS_QUERY_KEY, serverCatalogSetUpApps)
    const waited = vi.fn()

    void readSetUpAppsWaitingTheFirstTime(queryClient, testRunAuthed).then(waited)

    await vi.advanceTimersByTimeAsync(499)
    expect(waited).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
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
