import { HttpClientError, HttpClientRequest } from '@effect/platform'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { type AppCatalog, search } from '@wildflowerhealthio/app-catalog-core-js'
import { CatalogReading, PUBLIC_CATALOG_SOURCE } from '@wildflowerhealthio/apps-core-js'
import { Array, Option } from 'effect'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

// `browse.tsx` calls `createFileRoute(...)` at import and its `PageHeader` back
// link renders a TanStack `<Link>`; stub both so the page renders without a
// `RouterProvider`.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    createFileRoute: () => (config: unknown) => config,
    Link: ({ to, children }: { to?: string; children?: ReactNode }) => <a href={to}>{children}</a>,
  }
})

import { CatalogBrowser } from './-catalog-browser.tsx'
import { BrowseAppsScreen } from './browse.tsx'

const bundledApps: AppCatalog.Catalog = Option.getOrThrow(PUBLIC_CATALOG_SOURCE.bundledCatalog)

/** Fewer apps than the bundled copy, so a page showing them shows the live catalog. */
const liveApps: AppCatalog.Catalog = Array.take(bundledApps, 2)

const renderScreen = (): void => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <BrowseAppsScreen />
    </QueryClientProvider>
  )
}

/** Where each listed app's row links, in the page's order. */
const listedLinks = (): readonly (string | null)[] =>
  within(screen.getByRole('list'))
    .getAllByRole('link')
    .map((link) => link.getAttribute('href'))

const helpUrlsOf = (apps: AppCatalog.Catalog): readonly (string | undefined)[] =>
  apps.map(({ helpUrl }) => helpUrl)

describe('<BrowseAppsScreen>', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  test('lists the catalog the public catalog answers, and says it is live', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json(liveApps)))
    )
    renderScreen()

    expect(await screen.findByText('Listed now by app-catalog.wildflowerhealth.io.')).toBeTruthy()
    expect(listedLinks()).toEqual(helpUrlsOf(liveApps))
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('falls back to the bundled list when the catalog cannot be reached, and says so', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch')))
    )
    renderScreen()

    expect((await screen.findByRole('status')).textContent).toContain(
      'app-catalog.wildflowerhealth.io couldn’t be reached, so this is the list that came with this version of the launcher.'
    )
    expect(listedLinks()).toEqual(helpUrlsOf(bundledApps))
    expect(screen.queryByText(/Listed now by/)).toBeNull()
  })

  test('narrows the list to the apps the search finds, and says when none match', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json(bundledApps)))
    )
    renderScreen()
    const searchField = await screen.findByLabelText('Search apps')

    const foundApps = search(bundledApps, 'pebble')
    expect(foundApps.length).toBeGreaterThan(0)
    expect(foundApps.length).toBeLessThan(bundledApps.length)
    fireEvent.change(searchField, { target: { value: 'pebble' } })
    expect(listedLinks()).toEqual(helpUrlsOf(foundApps))

    fireEvent.change(searchField, { target: { value: 'no such app anywhere' } })
    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.getByText('No apps match your search.')).toBeTruthy()
  })
})

describe('<CatalogBrowser>', () => {
  afterEach(() => {
    cleanup()
  })

  test('names each catalog when it shows more than one, and says which could not be read', () => {
    const request = HttpClientRequest.get('https://server.example/apps')
    render(
      <CatalogBrowser
        catalogReadings={[
          CatalogReading.Live({ baseUrl: PUBLIC_CATALOG_SOURCE.baseUrl, apps: liveApps }),
          CatalogReading.Unreadable({
            baseUrl: new URL('https://server.example/'),
            readFailure: new HttpClientError.RequestError({ request, reason: 'Transport' }),
          }),
        ]}
        readAgain={() => undefined}
      />
    )

    expect(screen.getAllByRole('heading').map(({ textContent }) => textContent)).toEqual([
      'app-catalog.wildflowerhealth.io',
      'server.example',
    ])
    expect(screen.getByRole('status').textContent).toContain('server.example couldn’t be reached.')
    expect(listedLinks()).toEqual(helpUrlsOf(liveApps))
  })
})
