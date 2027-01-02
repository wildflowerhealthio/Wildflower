import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import { homeScreenQueryOptions } from '@wildflowerhealthio/apps-react'
import { makeBearerAuthStateStore } from '@wildflowerhealthio/authorization-react'
import { TELEMETRY_CONSENT_COPY } from '@wildflowerhealthio/branding-core'
import { AuthStateProvider } from '@wildflowerhealthio/react-kitchen-sink'
import { TelemetryConsentGate } from '@wildflowerhealthio/telemetry-react'
import { Layer, Option } from 'effect'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

import { buildAppQueryRuntime } from '../client/app-query-runtime.ts'
import { routeTree } from '../routeTree.gen.ts'
import { ServerKind } from './server-kind.ts'
import { storeConsent } from './telemetry-consent.test-helpers.ts'

/** The launcher's own route tree at `path`, under the consent gate, signed in to a server that answers nothing. */
const renderLauncherAt = async (
  path: string,
  serverKind: ServerKind = ServerKind.Wildflower()
): Promise<void> => {
  const tokenStore = makeBearerAuthStateStore(window.sessionStorage, 'server')
  tokenStore.writeSession({ serverUrl: 'https://lovelace.example', bearer: 'bearer' })
  const { runAuthed, runtimeLayer } = buildAppQueryRuntime(tokenStore, () => undefined, Layer.empty)
  const queryClient = new QueryClient()
  // Home has read that the server keeps no home screen yet.
  queryClient.setQueryData(homeScreenQueryOptions(runAuthed).queryKey, Option.none())
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    context: {
      queryClient,
      runAuthed,
      runtimeLayer,
      awaitAuthReady: () => Promise.resolve(),
      serverKind,
    },
  })
  await router.load()
  render(
    <TelemetryConsentGate copy={TELEMETRY_CONSENT_COPY} onDecided={() => undefined}>
      <QueryClientProvider client={queryClient}>
        <AuthStateProvider store={tokenStore}>
          <RouterProvider router={router} />
        </AuthStateProvider>
      </QueryClientProvider>
    </TelemetryConsentGate>
  )
}

/** The brand bars on the page, by their link to the marketing site. */
const brandBars = (): readonly HTMLElement[] =>
  screen.queryAllByRole('link', { name: 'Wildflower, home' })

beforeEach(() => {
  storeConsent({ crashReports: false, performance: false })
  vi.stubGlobal('fetch', () => new Promise<Response>(() => undefined))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe('the brand bar', () => {
  test.each([
    { path: '/home', title: 'Apps', serverKind: ServerKind.Wildflower() },
    { path: '/settings', title: 'Settings', serverKind: ServerKind.Wildflower() },
    {
      path: '/fhir-home',
      title: 'Home',
      serverKind: ServerKind.PlainSmart({
        fhirBaseUrl: 'https://lovelace.example/r4',
        patient: undefined,
      }),
    },
  ])(
    'is over $path once, with the telemetry answer, above the page’s one title',
    async ({ path, title, serverKind }) => {
      await renderLauncherAt(path, serverKind)

      const [pageTitle, ...otherTitles] = await screen.findAllByRole('heading', { level: 1 })
      const [bar, ...otherBars] = brandBars()
      expect([pageTitle?.textContent, otherTitles, otherBars]).toEqual([title, [], []])
      expect(
        screen.getAllByRole('button', { name: 'Telemetry: off, change telemetry settings' })
      ).toHaveLength(1)
      expect(pageTitle === undefined ? undefined : bar?.compareDocumentPosition(pageTitle)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING
      )
    }
  )

  test('is not over the landing, which has the site’s header', async () => {
    await renderLauncherAt('/')

    await screen.findByRole('heading', { level: 1, name: 'Wildflower' })
    expect(screen.queryByRole('button', { name: /change telemetry settings/ })).toBeNull()
  })
})
