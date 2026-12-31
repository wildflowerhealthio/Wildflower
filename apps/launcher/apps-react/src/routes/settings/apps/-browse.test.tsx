import { HttpClientError, HttpClientRequest } from '@effect/platform'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { AppCatalog, search } from '@wildflowerhealthio/app-catalog-core-js'
import {
  CatalogReading,
  HomeScreen,
  WILDFLOWER_CATALOG_SOURCE,
} from '@wildflowerhealthio/apps-core-js'
import { Array, Match, Option, Schema } from 'effect'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

// The root context the `useRouteContext` mock reads; its `runAuthed` is set
// below, once the test server's imports are in.
const { routeContext } = vi.hoisted(() => ({ routeContext: { runAuthed: {} } }))

// `browse.tsx` calls `createFileRoute(...)` at import and its `PageHeader` back
// link renders a TanStack `<Link>`; stub both so the page renders without a
// `RouterProvider`. The rows read `runAuthed` off the root context.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    createFileRoute: () => (config: unknown) => config,
    Link: ({ to, children }: { to?: string; children?: ReactNode }) => <a href={to}>{children}</a>,
    useRouteContext: ({ select }: { select: (context: unknown) => unknown }) =>
      select(routeContext),
  }
})

import { serverSupportQueryOptions } from '../../../server-support-query.ts'
import {
  holdingNoClient,
  homeScreenStore,
  renderWithQueryClient,
  requestedUrlOf,
  SERVER_CATALOG_URL,
  stubCatalogAndServer,
  testRunAuthed,
} from '../../../stub-server.test-helpers.tsx'
import { CatalogBrowser, MOST_APPS_SHOWN_PER_CATALOG } from './-catalog-browser.tsx'
import { BrowseAppsScreen } from './browse.tsx'
import iconStyles from '../../../catalog-apps/catalog-app-icon.module.css'

routeContext.runAuthed = testRunAuthed

const bundledApps: AppCatalog.Catalog = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)

/** Fewer apps than the bundled copy, so a page showing them shows the live catalog. */
const liveApps: AppCatalog.Catalog = Array.take(bundledApps, 2)

const WILDFLOWER_CATALOG_NAME = 'app-catalog.wildflowerhealth.io'

/** Renders the page over a server already known to have what the launcher needs. */
const renderScreen = (): void => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(serverSupportQueryOptions(testRunAuthed).queryKey, true)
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

/** `fetch` answering as `answer`, but for the server's own catalog, of which there is none. */
const besideNoServerCatalog =
  (answer: () => Promise<Response>): typeof fetch =>
  (input) =>
    requestedUrlOf(input).href === SERVER_CATALOG_URL
      ? Promise.resolve(new Response(null, { status: 404 }))
      : answer()

const unreachable = (): Promise<Response> => Promise.reject(new TypeError('Failed to fetch'))

describe('<BrowseAppsScreen>', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  test('lists the catalog Wildflower’s catalog answers, and says it is the current list', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(besideNoServerCatalog(() => Promise.resolve(Response.json(liveApps))))
    )
    renderScreen()

    expect(
      await screen.findByText(`The current list from ${WILDFLOWER_CATALOG_NAME}.`)
    ).toBeTruthy()
    expect(listedLinks()).toEqual(helpUrlsOf(liveApps))
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('reads the catalog as a CORS simple request: a GET with no credentials and no headers', async () => {
    const fetchSpy = vi.fn(besideNoServerCatalog(() => Promise.resolve(Response.json(liveApps))))
    vi.stubGlobal('fetch', fetchSpy)
    renderScreen()
    await screen.findByText(`The current list from ${WILDFLOWER_CATALOG_NAME}.`)

    // No header at all: no `authorization`, and none of Effect's trace
    // propagation (`traceparent`, `b3`), which would send a preflight GitHub
    // Pages refuses. Only the catalog's requests: the rows' reads go to the
    // server.
    const catalogCalls = fetchSpy.mock.calls.filter(
      ([url]) => requestedUrlOf(url).origin === new URL(AppCatalog.CATALOG_URL).origin
    )
    expect(
      catalogCalls.map(([url, init]) => ({
        url,
        method: init?.method,
        credentials: init?.credentials,
        headerNames: [...new Headers(init?.headers).keys()],
      }))
    ).toEqual([
      { url: new URL(AppCatalog.CATALOG_URL), method: 'GET', credentials: 'omit', headerNames: [] },
    ])
  })

  test('falls back to the bundled list when the catalog cannot be read, and says so', async () => {
    vi.stubGlobal('fetch', vi.fn(besideNoServerCatalog(unreachable)))
    renderScreen()

    expect((await screen.findByRole('status')).textContent).toContain(
      `Couldn’t get the current list from ${WILDFLOWER_CATALOG_NAME}, so this is the list that came with this version of the launcher.`
    )
    expect(listedLinks()).toEqual(helpUrlsOf(bundledApps))
    expect(screen.queryByText(/The current list from/)).toBeNull()
  })

  test('reads the catalog again on Try again', async () => {
    const readCatalog = vi
      .fn<typeof fetch>(unreachable)
      .mockImplementationOnce(unreachable)
      .mockImplementationOnce(() => Promise.resolve(Response.json(liveApps)))
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>((input, init) =>
        requestedUrlOf(input).href === AppCatalog.CATALOG_URL
          ? readCatalog(input, init)
          : Promise.resolve(Response.json({}, { status: 404 }))
      )
    )
    renderScreen()

    fireEvent.click(
      within(await screen.findByRole('status')).getByRole('button', { name: 'Try again' })
    )

    expect(
      await screen.findByText(`The current list from ${WILDFLOWER_CATALOG_NAME}.`)
    ).toBeTruthy()
    expect(listedLinks()).toEqual(helpUrlsOf(liveApps))
    expect(readCatalog).toHaveBeenCalledTimes(2)
  })

  test('falls back when an app of the catalog links to a javascript: URL, and shows nothing of it', async () => {
    const [firstApp] = liveApps
    const hostileApps = [{ ...firstApp, name: 'Hostile app', helpUrl: 'javascript:alert(1)' }]
    vi.stubGlobal(
      'fetch',
      vi.fn(besideNoServerCatalog(() => Promise.resolve(Response.json(hostileApps))))
    )
    renderScreen()

    expect(await screen.findByRole('status')).toBeTruthy()
    expect(listedLinks()).toEqual(helpUrlsOf(bundledApps))
    expect(screen.queryByText('Hostile app')).toBeNull()
    expect(document.body.innerHTML).not.toContain('javascript:')
  })

  test('narrows the list to the apps the search finds, and says when none match', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(besideNoServerCatalog(() => Promise.resolve(Response.json(bundledApps))))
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

  test('lists the server’s own apps beside the catalog’s, each under where it comes from, and offers no Remove for one that comes with the server', async () => {
    const [serverApp] = bundledApps
    if (serverApp === undefined) throw new Error('the bundled catalog is empty')
    const store = homeScreenStore(Option.some(HomeScreen.make([])))
    stubCatalogAndServer(
      [],
      (request) =>
        Option.getOrElse(store.answer(request), () =>
          Response.json({ software_id: serverApp.id, wildflower_kept: 'server_defined' })
        ),
      Option.some([serverApp])
    )
    renderScreen()

    const serverSection = within(await screen.findByRole('region', { name: 'server.example' }))
    expect(serverSection.getByRole('heading', { name: 'server.example' })).toBeTruthy()
    expect(
      await serverSection.findByRole('button', { name: `Add ${serverApp.name} to home screen` })
    ).toBeTruthy()
    expect(
      serverSection.getByText('Comes with your server, but not on your home screen.')
    ).toBeTruthy()
    expect(serverSection.queryByRole('button', { name: `Remove ${serverApp.name}` })).toBeNull()
    expect(screen.getByRole('region', { name: WILDFLOWER_CATALOG_NAME })).toBeTruthy()
  })

  test('over a server without what the launcher needs, says it needs an update and reads no app’s standing', async () => {
    window.sessionStorage.clear()
    // A server that advertises neither registration nor `$set-context`.
    const serverRequests = stubCatalogAndServer(liveApps, (request) =>
      Match.value(request.path).pipe(
        Match.when('/metadata', () =>
          Response.json({ resourceType: 'CapabilityStatement', rest: [] })
        ),
        Match.when('/.well-known/smart-configuration', () => Response.json({})),
        Match.orElse(() => holdingNoClient(request))
      )
    )
    renderWithQueryClient(<BrowseAppsScreen />)

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your server needs an update before the launcher can show your apps. Update it, then reload this page.'
    )
    expect(screen.queryByRole('list')).toBeNull()
    expect(serverRequests.filter(({ path }) => path.startsWith('/authorization/'))).toEqual([])
  })
})

describe('<CatalogBrowser>', () => {
  beforeEach(() => {
    stubCatalogAndServer([], holdingNoClient)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  const unreadableAt = (baseUrl: string): CatalogReading =>
    CatalogReading.Unreadable({
      baseUrl: new URL(baseUrl),
      readFailure: new HttpClientError.RequestError({
        request: HttpClientRequest.get(`${baseUrl}apps`),
        reason: 'Transport',
      }),
    })

  test('names each catalog by host and path when it shows more than one', () => {
    renderWithQueryClient(
      <CatalogBrowser
        catalogReadings={[
          CatalogReading.Live({ baseUrl: new URL('https://catalogs.example/a/'), apps: liveApps }),
          unreadableAt('https://catalogs.example/b/'),
        ]}
        isReading={false}
        readAgain={() => undefined}
      />
    )

    expect(screen.getAllByRole('heading').map(({ textContent }) => textContent)).toEqual([
      'catalogs.example/a',
      'catalogs.example/b',
    ])
    expect(screen.getByRole('status').textContent).toContain(
      'Couldn’t get the list of apps from catalogs.example/b.'
    )
    expect(listedLinks()).toEqual(helpUrlsOf(liveApps))
  })

  test('shows no search field when the only catalog cannot be read, and Try again reads it again', () => {
    const readAgain = vi.fn()
    renderWithQueryClient(
      <CatalogBrowser
        catalogReadings={[unreadableAt('https://server.example/')]}
        isReading={false}
        readAgain={readAgain}
      />
    )

    expect(screen.queryByLabelText('Search apps')).toBeNull()
    expect(screen.getByRole('status').textContent).toContain(
      'Couldn’t get the list of apps from server.example.'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(readAgain).toHaveBeenCalledTimes(1)
  })

  test('disables Try again while the catalogs are read again', () => {
    renderWithQueryClient(
      <CatalogBrowser
        catalogReadings={[unreadableAt('https://server.example/')]}
        isReading
        readAgain={() => undefined}
      />
    )

    expect(screen.getByRole('button', { name: 'Trying again…' })).toHaveProperty('disabled', true)
  })

  test('shows a plain square where an icon does not load as an image', () => {
    renderWithQueryClient(
      <CatalogBrowser
        catalogReadings={[
          CatalogReading.Live({ baseUrl: new URL('https://server.example/'), apps: liveApps }),
        ]}
        isReading={false}
        readAgain={() => undefined}
      />
    )
    const [brokenRow, loadedRow] = screen.getAllByRole('listitem')
    const brokenIcon = brokenRow?.querySelector('img')
    if (brokenIcon === null || brokenIcon === undefined) throw new Error('the row shows no icon')

    fireEvent.error(brokenIcon)

    expect(brokenRow?.querySelector('img')).toBeNull()
    expect(brokenRow?.querySelector(`.${iconStyles['catalog-app-icon--missing']}`)).not.toBeNull()
    expect(loadedRow?.querySelector('img')?.getAttribute('src')).toBe(liveApps[1]?.iconUrl)
  })

  test('says when a catalog lists no apps', () => {
    renderWithQueryClient(
      <CatalogBrowser
        catalogReadings={[
          CatalogReading.Live({ baseUrl: new URL('https://server.example/'), apps: [] }),
        ]}
        isReading={false}
        readAgain={() => undefined}
      />
    )

    expect(screen.getByText('This catalog lists no apps.')).toBeTruthy()
  })

  test('lists at most MOST_APPS_SHOWN_PER_CATALOG apps of a catalog, and says so', () => {
    const [firstApp] = liveApps
    if (firstApp === undefined) throw new Error('the bundled catalog lists no app')
    const manyApps = Array.makeBy(MOST_APPS_SHOWN_PER_CATALOG + 1, (index) => ({
      ...firstApp,
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    }))
    renderWithQueryClient(
      <CatalogBrowser
        catalogReadings={[
          CatalogReading.Live({ baseUrl: new URL('https://server.example/'), apps: manyApps }),
        ]}
        isReading={false}
        readAgain={() => undefined}
      />
    )

    expect(
      screen.getByText(
        `Showing the first ${MOST_APPS_SHOWN_PER_CATALOG} of ${MOST_APPS_SHOWN_PER_CATALOG + 1}; search to find the rest.`
      )
    ).toBeTruthy()
    expect(listedLinks()).toHaveLength(MOST_APPS_SHOWN_PER_CATALOG)
  })
})
