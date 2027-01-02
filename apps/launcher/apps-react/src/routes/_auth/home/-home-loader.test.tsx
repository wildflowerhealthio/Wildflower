import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import { HomeScreenText } from '@wildflowerhealthio/apps-core-js'
import { Layer, Option } from 'effect'
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test'

import { HOME_SCREEN_QUERY_KEY } from '../../../home-screen/home-screen-query.ts'
import { PickedLaunchPatientProvider } from '../../../launch-patient/picked-launch-patient-provider.tsx'
import { routeTree } from '../../../routeTree.gen.ts'
import {
  FIRST_HOME_SCREEN,
  listingClients,
  SERVER_ORIGIN,
  serverCatalogSetUpApps,
  servingNothingElse,
  stubServer,
  testRunAuthed,
} from '../../../stub-server.test-helpers.tsx'

beforeEach(() => {
  // The router restores scroll on navigation, which jsdom doesn't implement.
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.sessionStorage.clear()
  document.body.innerHTML = ''
})

test('Home first draws its tiles, never that it is still reading the apps', async () => {
  // Arrange — the home screen is read; the apps set up on the server are not.
  stubServer((request) =>
    listingClients(serverCatalogSetUpApps)(request).pipe(
      Option.getOrElse(() => servingNothingElse(request))
    )
  )
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  queryClient.setQueryData(
    HOME_SCREEN_QUERY_KEY,
    Option.some({
      id: 'home',
      versionId: '1',
      text: HomeScreenText.Readable({ homeScreen: FIRST_HOME_SCREEN }),
      resource: {},
    })
  )
  queryClient.setQueryData(['server-support'], true)
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ['/home'] }),
    context: {
      queryClient,
      runAuthed: testRunAuthed,
      runtimeLayer: Layer.die('the runtime is not used by the home screen'),
    },
  })
  const drawn: string[] = []
  const observer = new MutationObserver(() => {
    drawn.push(document.body.textContent)
  })
  observer.observe(document.body, { childList: true, subtree: true, characterData: true })

  // Act
  render(
    <QueryClientProvider client={queryClient}>
      {/* As the launcher's home layout holds it over Home. */}
      <PickedLaunchPatientProvider fhirBaseUrl={SERVER_ORIGIN}>
        <RouterProvider router={router} />
      </PickedLaunchPatientProvider>
    </QueryClientProvider>
  )
  await screen.findByText('Wildflower App Catalog')
  observer.disconnect()

  // Assert
  expect(drawn.filter((page) => page.includes('Reading the apps set up'))).toEqual([])
})
