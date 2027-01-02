import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import {
  HomeScreen,
  HomeScreenText,
  SERVER_CATALOG_SOFTWARE_IDS,
} from '@wildflowerhealthio/apps-core-js'
import {
  readSeenWalkthrough,
  WALKTHROUGH_ANCHOR_ATTRIBUTE,
  writeSeenWalkthrough,
} from '@wildflowerhealthio/walkthrough-core'
import { DateTime, Layer, Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { HOME_SCREEN_QUERY_KEY } from '../../../home-screen/home-screen-query.ts'
import { PickedLaunchPatientProvider } from '../../../launch-patient/picked-launch-patient-provider.tsx'
import type { RunAuthed } from '../../../router-context.ts'
import { routeTree } from '../../../routeTree.gen.ts'
import { SET_UP_APPS_QUERY_KEY } from '../../../set-up-apps/set-up-apps-query.ts'
import {
  FIRST_HOME_SCREEN,
  SERVER_ORIGIN,
  serverCatalogSetUpApps,
} from '../../../stub-server.test-helpers.tsx'
import {
  appTileAnchor,
  LAUNCHER_WALKTHROUGH_ID,
  LAUNCHER_WALKTHROUGH_STEPS,
  LAUNCHER_WALKTHROUGH_VERSION,
  LauncherWalkthroughAnchor,
} from './-home-walkthrough.ts'

beforeEach(() => {
  window.localStorage.clear()
  // jsdom lays nothing out, so every element reads as unrendered, and the
  // walkthrough would drop every step. Give each element a box.
  vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(() => {
    const boxes = [DOMRect.fromRect({ x: 0, y: 0, width: 40, height: 20 })]
    return Object.assign(boxes, { item: (index: number) => boxes[index] ?? null })
  })
  // The router restores scroll on navigation, which jsdom doesn't implement.
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.localStorage.clear()
  // driver.js leaves its overlay on `body`, outside what `cleanup` unmounts.
  document.body.innerHTML = ''
})

/**
 * The slice's routes at `path` on a memory history, over a server whose home
 * screen is `homeScreen`; returns the history.
 */
const renderHomeAt = (
  path: string,
  homeScreen: HomeScreen.Type = FIRST_HOME_SCREEN,
  { setUpAppsRead = true }: { readonly setUpAppsRead?: boolean } = {}
): ReturnType<typeof createMemoryHistory> => {
  const history = createMemoryHistory({ initialEntries: [path] })
  // Home's reads, the home screen and the apps set up on a new server, are
  // already in the cache, and stay current.
  const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  queryClient.setQueryData(
    HOME_SCREEN_QUERY_KEY,
    Option.some({
      id: 'home',
      versionId: '1',
      text: HomeScreenText.Readable({ homeScreen }),
      resource: {},
    })
  )
  queryClient.setQueryData(['server-support'], true)
  // Left out, the apps set up are read through `runAuthed`, which fails.
  if (setUpAppsRead) queryClient.setQueryData(SET_UP_APPS_QUERY_KEY, serverCatalogSetUpApps)
  const runAuthed: RunAuthed = () => Promise.reject(new Error('the home screen is already read'))
  const router = createRouter({
    routeTree,
    history,
    context: {
      queryClient,
      runAuthed,
      runtimeLayer: Layer.die('the runtime is not used by the home screen'),
    },
  })
  render(
    <QueryClientProvider client={queryClient}>
      {/* As the launcher's home layout holds it over Home. */}
      <PickedLaunchPatientProvider fhirBaseUrl={SERVER_ORIGIN}>
        <RouterProvider router={router} />
      </PickedLaunchPatientProvider>
    </QueryClientProvider>
  )
  return history
}

/** The anchors on the page that a step of the launcher's walkthrough points at. */
const anchorsOnPage = (): ReadonlyArray<string> =>
  LAUNCHER_WALKTHROUGH_STEPS.map(({ anchor }) => anchor).filter(
    (anchor) => document.querySelector(`[${WALKTHROUGH_ANCHOR_ATTRIBUTE}="${anchor}"]`) !== null
  )

/**
 * How long a popover may take to show: the walkthrough waits up to two
 * seconds for anchors a home screen without apps never renders.
 */
const POPOVER_TIMEOUT_MS = 3_000

/** The walkthrough's popover while it shows the step titled `title`. */
const findPopover = (title: string): Promise<HTMLElement> =>
  screen.findByRole('dialog', { name: title }, { timeout: POPOVER_TIMEOUT_MS })

/** Keeps a record of the launcher's walkthrough, as a returning visitor has. */
const recordSeen = (): void => {
  writeSeenWalkthrough(window.localStorage, LAUNCHER_WALKTHROUGH_ID, {
    version: LAUNCHER_WALKTHROUGH_VERSION,
    outcome: 'Skipped',
    decidedAt: DateTime.unsafeMake('2026-10-22T12:00:00.000Z'),
  })
}

const recordedOutcome = (): string | undefined =>
  readSeenWalkthrough(window.localStorage, LAUNCHER_WALKTHROUGH_ID, LAUNCHER_WALKTHROUGH_VERSION)
    ?.outcome

const [firstStep] = LAUNCHER_WALKTHROUGH_STEPS
if (firstStep === undefined) {
  throw new Error('the walkthrough has no steps')
}

describe("the launcher's walkthrough", () => {
  it('should point only at apps a first run puts on the home screen', () => {
    expect(
      Object.values(SERVER_CATALOG_SOFTWARE_IDS).filter(
        (softwareId) => !HomeScreen.showsApp(FIRST_HOME_SCREEN, softwareId)
      )
    ).toStrictEqual([])
  })

  it("should find every step's control on a home screen with apps", async () => {
    // Arrange
    recordSeen()

    // Act
    renderHomeAt('/home')
    await screen.findByRole('link', { name: 'Wildflower Server Docs' })

    // Assert
    expect(anchorsOnPage()).toStrictEqual(LAUNCHER_WALKTHROUGH_STEPS.map(({ anchor }) => anchor))
  })

  it("should drop the steps of apps that aren't on the home screen", async () => {
    // Arrange
    recordSeen()

    // Act
    renderHomeAt(
      '/home',
      HomeScreen.make([HomeScreen.makeApp(SERVER_CATALOG_SOFTWARE_IDS.serverDocs)])
    )
    await screen.findByRole('link', { name: 'Wildflower Server Docs' })

    // Assert
    const missingAnchor = appTileAnchor(SERVER_CATALOG_SOFTWARE_IDS.appCatalog)
    expect(anchorsOnPage()).toStrictEqual(
      LAUNCHER_WALKTHROUGH_STEPS.map(({ anchor }) => anchor).filter(
        (anchor) => anchor !== missingAnchor
      )
    )
    expect(anchorsOnPage()).toContain(appTileAnchor(SERVER_CATALOG_SOFTWARE_IDS.serverDocs))
  })

  it('should keep only Settings on a home screen with no apps', async () => {
    // Arrange
    recordSeen()

    // Act
    renderHomeAt('/home', HomeScreen.make([]))
    await screen.findByText(/Nothing is on your home screen/)

    // Assert
    expect(anchorsOnPage()).toStrictEqual([LauncherWalkthroughAnchor.settings])
  })

  it('should wait until the apps set up on the server are read', async () => {
    // Arrange / Act: a first visit, whose read of the apps fails.
    renderHomeAt('/home', FIRST_HOME_SCREEN, { setUpAppsRead: false })
    await screen.findByRole('button', { name: 'Try again' }, { timeout: POPOVER_TIMEOUT_MS })

    // Assert
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('should open on a first visit, and stay closed once skipped', async () => {
    // Arrange
    renderHomeAt('/home')

    // Act
    const popover = await findPopover(firstStep.title)
    fireEvent.click(within(popover).getByRole('button', { name: 'Skip' }))

    // Assert
    await waitFor(() => {
      expect(recordedOutcome()).toBe('Skipped')
    })
    expect(screen.queryByRole('dialog', { name: firstStep.title })).toBeNull()
  })

  it('should not open while the home screen is being arranged', async () => {
    // Arrange / Act
    renderHomeAt('/home?edit=true')
    await screen.findByRole('button', { name: 'Done' })

    // Assert: past the walkthrough's longest wait for its anchors.
    await new Promise((resolve) => setTimeout(resolve, 2_200))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(recordedOutcome()).toBeUndefined()
  })

  it("should show again from Settings' Show walkthrough again, and drop the request once done", async () => {
    // Arrange
    recordSeen()

    // Act
    const history = renderHomeAt('/home?walkthrough=show')
    const lastPopover = await LAUNCHER_WALKTHROUGH_STEPS.slice(1).reduce(
      async (shown, { title }) => {
        fireEvent.click(within(await shown).getByRole('button', { name: 'Next' }))
        return findPopover(title)
      },
      findPopover(firstStep.title)
    )
    fireEvent.click(within(lastPopover).getByRole('button', { name: 'Done' }))

    // Assert
    await waitFor(() => {
      expect(recordedOutcome()).toBe('Finished')
    })
    await waitFor(() => {
      expect(history.location.search).toBe('')
    })
    expect(history.location.pathname).toBe('/home')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
