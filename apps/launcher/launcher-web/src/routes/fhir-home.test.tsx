import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { APP_DESCRIPTIONS, SMART_APP_LAUNCH_PAGES } from '@wildflowerhealthio/branding-core'
import {
  decodeFhirBaseUrl,
  EMPTY_IN_PROCESS_BASE_URL,
  IN_PROCESS_BASE_URL,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { inProcessServerAt } from '@wildflowerhealthio/smart-app-react'
import { Option } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import { FhirServerHome, InProcessServerHome } from './fhir-home.tsx'

/** The SMART Health IT launcher's "Launch as logged in patient" demo server. */
const LAUNCHER_FHIR_BASE_URL =
  'https://launch.smarthealthit.org/v/r4/sim/WzMsIjZiMjIzZjg5LWU3MjYtNDRkYS04MWFkLTAzZDMwZmM2MTI1NCIsImR0ci1wcmFjdC0yIiwiQVVUTyIsMSwwLDAsIiIsIiIsIiIsIiIsIiIsIiIsIiIsMCwyLCIiXQ/fhir'

/** A plain SMART server that is not the launcher. */
const OTHER_FHIR_BASE_URL = 'https://fhir.example.org/r4'

/** Mount {@link FhirServerHome} on `server`. */
const renderFhirServerHome = (
  server: { readonly fhirBaseUrl: string; readonly patient: string | undefined } = {
    fhirBaseUrl: LAUNCHER_FHIR_BASE_URL,
    patient: undefined,
  }
): void => renderAtFhirHome(<FhirServerHome server={server} />)

/**
 * Mount `home` at `/fhir-home` inside a minimal router (its header is a
 * router-aware component).
 */
const renderAtFhirHome = (home: JSX.Element): void => {
  const rootRoute = createRootRoute()
  const fhirHomeRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/fhir-home',
    component: () => home,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([fhirHomeRoute]),
    history: createMemoryHistory({ initialEntries: ['/fhir-home'] }),
  })
  render(<RouterProvider router={router} />)
}

/** The app tiles' links, in the order the page lists them. */
const findAppLinks = async (): Promise<readonly HTMLAnchorElement[]> => {
  const appList = await screen.findByRole('list', { name: 'Apps' })
  return within(appList).getAllByRole<HTMLAnchorElement>('link')
}

afterEach(() => {
  cleanup()
})

describe('FhirServerHome', () => {
  test('says the server is a plain SMART server, naming its FHIR base', async () => {
    // Act
    renderFhirServerHome()

    // Assert
    await screen.findByRole('heading', { name: 'Home' })
    expect(screen.getByText(LAUNCHER_FHIR_BASE_URL)).toBeDefined()
    expect(screen.getByText(/rather than a Wildflower server/)).toBeDefined()
  })

  test('offers no way to Settings, which a plain SMART server has none of', async () => {
    // Act
    renderFhirServerHome()

    // Assert — every link on the page is an app tile.
    await screen.findByRole('heading', { name: 'Home' })
    const appLinks = await findAppLinks()
    expect(screen.getAllByRole('link')).toEqual(appLinks)
    expect(screen.queryByRole('link', { name: 'Settings' })).toBeNull()
  })

  test('lists every hosted SMART app, by name and tagline, and nothing else', async () => {
    // Act
    renderFhirServerHome()

    // Assert
    const appLinks = await findAppLinks()
    const appTiles = appLinks.map((link) => link.textContent)
    expect(appTiles).toStrictEqual(
      SMART_APP_LAUNCH_PAGES.map(
        ({ app }) => `${APP_DESCRIPTIONS[app].name}${APP_DESCRIPTIONS[app].tagline}`
      )
    )
    expect(appTiles).toHaveLength(7)
    expect(screen.queryByRole('link', { name: /FHIR Sync for Pebble/ })).toBeNull()
  })

  test("links each app's root at its published origin", async () => {
    // Act
    renderFhirServerHome()

    // Assert
    const appLinks = await findAppLinks()
    expect(appLinks.map((link) => link.href.split('?')[0])).toStrictEqual([
      'https://medications.wildflowerhealth.io/',
      'https://importer.wildflowerhealth.io/',
      'https://plots.wildflowerhealth.io/',
      'https://assistant.wildflowerhealth.io/',
      'https://derivation.wildflowerhealth.io/',
      'https://synthetic-data.wildflowerhealth.io/',
      'https://strength.wildflowerhealth.io/',
    ])
  })

  test("EHR-launches each app through the launcher on one of its servers, with the session's patient", async () => {
    // Arrange
    const patient = '6b223f89-e726-44da-81ad-03d30fc61254'

    // Act
    renderFhirServerHome({ fhirBaseUrl: LAUNCHER_FHIR_BASE_URL, patient })

    // Assert
    for (const link of await findAppLinks()) {
      const launchSearch = new URL(link.href).searchParams
      expect(launchSearch.get('iss')).toBe('https://launch.smarthealthit.org/v/r4/fhir')
      const launchCode = launchSearch.get('launch') ?? ''
      expect(Buffer.from(launchCode, 'base64url').toString('utf8')).toContain(`"${patient}"`)
    }
  })

  test('standalone-launches each app against any other server', async () => {
    // Act
    renderFhirServerHome({ fhirBaseUrl: OTHER_FHIR_BASE_URL, patient: 'example' })

    // Assert
    for (const link of await findAppLinks()) {
      const launchSearch = new URL(link.href).searchParams
      expect([...launchSearch.entries()]).toStrictEqual([['iss', OTHER_FHIR_BASE_URL]])
    }
  })
})

describe('InProcessServerHome', () => {
  test.each([
    {
      address: IN_PROCESS_BASE_URL.href,
      text: 'This is a demo with made-up records. Each app you open from here starts its own copy of this server. Changes made in one app don’t show in another, and last until you leave the app.',
      leaveLabel: 'Leave the demo',
    },
    {
      address: EMPTY_IN_PROCESS_BASE_URL.href,
      text: 'This server started with no records. Each app you open from here starts its own copy of this server. Changes made in one app don’t show in another, and last until you leave the app.',
      leaveLabel: 'Leave this server',
    },
  ])(
    'at $address, says which server it is, opens each app on its own, and offers the way out',
    async ({ address, text, leaveLabel }) => {
      // Arrange
      const server = Option.getOrThrow(inProcessServerAt(decodeFhirBaseUrl(address)))
      const onLeaveServer = vi.fn<() => void>()

      // Act
      renderAtFhirHome(<InProcessServerHome server={server} onLeaveServer={onLeaveServer} />)

      // Assert
      const appLinks = await findAppLinks()
      expect(screen.getByText(text)).toBeDefined()
      expect(appLinks.map((link) => [...new URL(link.href).searchParams.entries()])).toStrictEqual(
        SMART_APP_LAUNCH_PAGES.map(() => [['iss', address]])
      )
      expect(screen.getAllByRole('link')).toEqual(appLinks)

      // Act
      fireEvent.click(screen.getByRole('button', { name: leaveLabel }))

      // Assert
      expect(onLeaveServer).toHaveBeenCalledOnce()
    }
  )
})
