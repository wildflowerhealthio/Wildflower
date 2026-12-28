import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  CatalogAppStanding,
  CatalogReading,
  defaultAppsOf,
  makeDefaultHomeScreen,
  HomeScreen,
  HomeScreenText,
  WILDFLOWER_CATALOG_SOURCE,
} from '@wildflowerhealthio/apps-core-js'
import {
  readSeenWalkthrough,
  WALKTHROUGH_ANCHOR_ATTRIBUTE,
  writeSeenWalkthrough,
} from '@wildflowerhealthio/walkthrough-core'
import { DateTime, Layer, Option, Schema } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { catalogAppStandingQueryKey } from '../../../catalog-apps/catalog-app-changes.ts'
import { catalogReadingsQueryOptions } from '../../../catalog-apps/catalog-readings-query.ts'
import { LAUNCHER_CATALOG_SOURCES } from '../../../catalog-apps/catalog-sources.ts'
import { HOME_SCREEN_QUERY_KEY } from '../../../home-screen/home-screen-query.ts'
import type { RunAuthed } from '../../../router-context.ts'
import { routeTree } from '../../../routeTree.gen.ts'
import {
  appTileAnchor,
  LAUNCHER_WALKTHROUGH_ID,
  LAUNCHER_WALKTHROUGH_STEPS,
  LAUNCHER_WALKTHROUGH_VERSION,
  LauncherWalkthroughAnchor,
  WALKTHROUGH_APP_IDS,
} from './-home-walkthrough.ts'

const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)
const defaultApps = defaultAppsOf(bundledApps)
const catalogBaseUrl = WILDFLOWER_CATALOG_SOURCE.baseUrl

/** The home screen a first run writes. */
const DEFAULT_HOME_SCREEN = makeDefaultHomeScreen(catalogBaseUrl, defaultApps)

/** A home screen of only the default apps whose catalog ids are `appIds`. */
const homeScreenOf = (appIds: readonly string[]): HomeScreen.Type =>
  HomeScreen.make(
    HomeScreen.knownEntriesOf(DEFAULT_HOME_SCREEN).filter(
      (entry) => entry.type === 'catalog-app' && appIds.includes(entry.id)
    )
  )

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
  homeScreen: HomeScreen.Type = DEFAULT_HOME_SCREEN
): ReturnType<typeof createMemoryHistory> => {
  const history = createMemoryHistory({ initialEntries: [path] })
  // Home's reads, the home screen, the catalog and where each app stands
  // (every one added), are already in the cache, and stay current.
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
  queryClient.setQueryData(['server-support'], {
    advertisesRegistration: true,
    advertisesSetContext: true,
  })
  queryClient.setQueryData(catalogReadingsQueryOptions(LAUNCHER_CATALOG_SOURCES).queryKey, [
    CatalogReading.Live({ baseUrl: catalogBaseUrl, apps: bundledApps }),
  ])
  for (const { app, clientMetadata } of defaultApps) {
    queryClient.setQueryData(
      catalogAppStandingQueryKey({ catalogBaseUrl, app }),
      CatalogAppStanding.Added({ clientMetadata })
    )
  }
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
      <RouterProvider router={router} />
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
      Object.values(WALKTHROUGH_APP_IDS).filter((appId) =>
        Option.isNone(
          HomeScreen.findEntry(
            DEFAULT_HOME_SCREEN,
            HomeScreen.catalogAppKeyOf({ catalog: catalogBaseUrl.href, id: appId })
          )
        )
      )
    ).toStrictEqual([])
  })

  it("should find every step's control on a home screen with apps", async () => {
    // Arrange
    recordSeen()

    // Act
    renderHomeAt('/home')
    await screen.findByRole('link', { name: 'Wildflower Plots' })

    // Assert
    expect(anchorsOnPage()).toStrictEqual(LAUNCHER_WALKTHROUGH_STEPS.map(({ anchor }) => anchor))
  })

  it("should drop the steps of apps that aren't on the home screen", async () => {
    // Arrange
    recordSeen()

    // Act
    renderHomeAt('/home', homeScreenOf([WALKTHROUGH_APP_IDS.plots]))
    await screen.findByRole('link', { name: 'Wildflower Plots' })

    // Assert
    const missingAnchors = [
      appTileAnchor(WALKTHROUGH_APP_IDS.syntheticDataLoader),
      appTileAnchor(WALKTHROUGH_APP_IDS.importer),
      appTileAnchor(WALKTHROUGH_APP_IDS.medications),
    ]
    expect(anchorsOnPage()).toStrictEqual(
      LAUNCHER_WALKTHROUGH_STEPS.map(({ anchor }) => anchor).filter(
        (anchor) => !missingAnchors.includes(anchor)
      )
    )
    expect(anchorsOnPage()).toContain(appTileAnchor(WALKTHROUGH_APP_IDS.plots))
  })

  it('should keep only Settings on a home screen with no apps', async () => {
    // Arrange
    recordSeen()

    // Act
    renderHomeAt('/home', HomeScreen.make([]))
    await screen.findByText(/No apps on your home screen/)

    // Assert
    expect(anchorsOnPage()).toStrictEqual([LauncherWalkthroughAnchor.settings])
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
