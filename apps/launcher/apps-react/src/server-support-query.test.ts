import { QueryClient } from '@tanstack/react-query'
import { Option } from 'effect'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import { serverSupportQueryOptions } from './server-support-query.ts'
import {
  advertisingEverything,
  holdingNoClient,
  stubCatalogAndServer,
  testRunAuthed,
} from './stub-server.test-helpers.tsx'

/** Reads whether the test server has what the launcher needs, as a page's query does. */
const readSupport = (): Promise<boolean> =>
  // A fresh cache each time, as a new page load starts with.
  new QueryClient().query(serverSupportQueryOptions(testRunAuthed))

/** A server that advertises neither registration nor `$set-context`. */
const advertisingNothing = ({ path }: { readonly path: string }): Response =>
  path === '/metadata'
    ? Response.json({ resourceType: 'CapabilityStatement', rest: [] })
    : Response.json({})

afterEach(() => {
  vi.unstubAllGlobals()
  window.sessionStorage.clear()
})

describe('whether the server has what the launcher needs', () => {
  test('a yes is remembered for the tab: the next page asks the server nothing', async () => {
    const requests = stubCatalogAndServer([], (request) =>
      Option.getOrElse(advertisingEverything(request), () => holdingNoClient(request))
    )

    const answers = [await readSupport(), await readSupport()]

    expect(answers).toEqual([true, true])
    expect(requests.map(({ path }) => path).toSorted()).toEqual([
      '/.well-known/smart-configuration',
      '/metadata',
    ])
  })

  test('a no is asked again on the next page, so an updated server is noticed', async () => {
    let updated = false
    const requests = stubCatalogAndServer([], (request) =>
      updated
        ? Option.getOrElse(advertisingEverything(request), () => holdingNoClient(request))
        : advertisingNothing(request)
    )

    const before = await readSupport()
    updated = true
    const after = await readSupport()

    expect([before, after]).toEqual([false, true])
    expect(requests).toHaveLength(4)
  })
})
