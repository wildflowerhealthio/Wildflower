import { useQuery } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  CatalogReading,
  defaultAppsOf,
  defaultHomeScreenOf,
  HomeScreen,
  homeScreenResourceOf,
  WILDFLOWER_CATALOG_SOURCE,
} from '@wildflowerhealthio/apps-core-js'
import { ErrorBodyRendererContext } from '@wildflowerhealthio/react-tundraish'
import { Array, Option, Schema } from 'effect'
import type { JSX, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

// The root context the `useRouteContext` mock reads; its `runAuthed` is set
// below, once the test server's imports are in.
const { routeContext } = vi.hoisted(() => ({ routeContext: { runAuthed: {} } }))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    // The page calls `createFileRoute` at module load; stub it so importing the
    // module doesn't pull in the real router.
    createFileRoute: () => (options: unknown) => options,
    // The page reads `runAuthed` off the root context.
    useRouteContext: ({ select }: { select: (context: unknown) => unknown }) =>
      select(routeContext),
    // A tile's launch link, and the header's Settings gear: a plain anchor at
    // the route's path, so they render without a router.
    Link: ({
      to,
      params,
      children,
      ...rest
    }: {
      readonly to: string
      readonly params?: { readonly id: string }
      readonly children: ReactNode
    }) => (
      <a href={params === undefined ? to : to.replace('$id', params.id)} {...rest}>
        {children}
      </a>
    ),
  }
})

import { homeScreenQueryOptions } from '../../../home-screen/home-screen-query.ts'
import {
  holdingNoClient,
  type HomeScreenStore,
  homeScreenStore,
  renderWithQueryClient,
  SERVER_ORIGIN,
  type ServerAnswer,
  type ServerRequest,
  stubCatalogAndServer,
  testRunAuthed,
} from '../../../stub-server.test-helpers.tsx'
import { encodeLaunchError } from './-launch-error.ts'
import { AppsHomeBody, AppsHomeError } from './index.tsx'

routeContext.runAuthed = testRunAuthed

const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)
const catalogBaseUrl = WILDFLOWER_CATALOG_SOURCE.baseUrl
const catalogReadings = [CatalogReading.Live({ baseUrl: catalogBaseUrl, apps: bundledApps })]
const defaultApps = defaultAppsOf(bundledApps)
const DEFAULT_HOME_SCREEN = defaultHomeScreenOf(catalogBaseUrl, defaultApps)

const appNamed = (name: string): AppCatalog.App => {
  const app = bundledApps.find((bundledApp) => bundledApp.name === name)
  if (app === undefined) throw new Error(`the bundled catalog has no ${name}`)
  return app
}
const medications = appNamed('Wildflower Medications')
const plots = appNamed('Wildflower Plots')

/** The home screen's entry for `app` of Wildflower's catalog. */
const entryOf = (app: AppCatalog.App): HomeScreen.CatalogApp => ({
  type: 'catalog-app',
  catalog: catalogBaseUrl.href,
  id: app.id,
})

/** An app no catalog the launcher reads lists. */
const goneApp: HomeScreen.CatalogApp = {
  type: 'catalog-app',
  catalog: catalogBaseUrl.href,
  id: '00000000-0000-4000-8000-000000000000',
}

const clinic: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: 'clinic-bookmark',
  name: 'My clinic',
  subtitle: Option.some('Book a visit'),
  url: 'https://clinic.example/book',
}

/** A registration's body, read for the catalog id it is for. */
const RegistrationBody = Schema.Struct({ software_id: Schema.String })
const softwareIdSentIn = Schema.decodeUnknownOption(RegistrationBody)

/** The catalog id the client id `clientId` is registered for, among the default apps. */
const softwareIdOf = (clientId: string): Option.Option<string> =>
  Array.findFirst(defaultApps, ({ clientMetadata }) => clientMetadata.client_id === clientId).pipe(
    Option.map(({ app }) => app.id)
  )

/**
 * A server holding the home screen `store` keeps, and a client for each
 * default app registered for its catalog id, but none for `notAdded`'s;
 * registering answers `200` with the catalog id it was asked for.
 */
const server =
  (store: HomeScreenStore, notAdded: readonly AppCatalog.App[] = []): ServerAnswer =>
  (request) =>
    Option.getOrElse(store.answer(request), () => {
      if (request.method === 'POST' && request.path === '/authorization/register') {
        return Response.json(Option.getOrThrow(softwareIdSentIn(request.body)))
      }
      const clientId = request.path.split('/').at(-1) ?? ''
      const notAddedIds = notAdded.map((app) => app.preassignedCredentials?.clientId)
      return request.method === 'GET' && !notAddedIds.includes(clientId)
        ? Option.match(softwareIdOf(clientId), {
            onNone: () => holdingNoClient(request),
            onSome: (softwareId) => Response.json({ software_id: softwareId }),
          })
        : holdingNoClient(request)
    })

/** What each request was, in order. */
const sent = (requests: readonly ServerRequest[]): readonly string[] =>
  requests.map(({ method, path }) => `${method} ${path}`)

/** The home screen page as the route shows it: the stored home screen, read through the cache. */
const HomeUnderTest = ({
  editing = false,
  launchError,
}: {
  readonly editing?: boolean
  readonly launchError?: string
}): JSX.Element => {
  const { data: storedHomeScreen } = useQuery(homeScreenQueryOptions(testRunAuthed))
  return storedHomeScreen === undefined ? (
    <p>Reading the home screen…</p>
  ) : (
    <AppsHomeBody
      storedHomeScreen={storedHomeScreen}
      catalogReadings={catalogReadings}
      editing={editing}
      launchError={launchError}
    />
  )
}

/** The tile of the entry named `name`. */
const tileOf = (name: string): HTMLElement => {
  const tile = screen.getByText(name).closest('li')
  if (tile === null) throw new Error(`no tile for ${name}`)
  return tile
}

/** What the tile named `name` shows: its note, if any, and whether a tap opens (a link), asks (a button) or does nothing. */
const shownTileOf = (
  name: string
): { readonly note: string | null; readonly opens: 'link' | 'button' | 'nothing' } => {
  const tile = tileOf(name)
  const note = tile.querySelector('[class*="app-tile__note"]')?.textContent ?? null
  if (tile.querySelector('a') !== null) return { note, opens: 'link' }
  if (tile.querySelector(`button[aria-label="Add ${name}"]`) !== null) {
    return { note, opens: 'button' }
  }
  return { note, opens: 'nothing' }
}

// jsdom does not implement the native <dialog>; stub the two methods `Dialog`
// drives, and put the originals back after each test.
const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal')
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close')

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(): void {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function close(): void {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  for (const [key, descriptor] of [
    ['showModal', originalShowModal],
    ['close', originalClose],
  ] as const) {
    if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, key)
    else Object.defineProperty(HTMLDialogElement.prototype, key, descriptor)
  }
})

describe('<AppsHomeError>', () => {
  test('keeps the Settings gear above the error body the app renders', () => {
    const denial = { error: 'InsufficientScope', missingScopes: ['system/*.cruds'] }
    render(
      <ErrorBodyRendererContext.Provider
        value={(error) => (error === denial ? <p>not allowed to read the home screen</p> : null)}
      >
        <AppsHomeError error={denial} />
      </ErrorBodyRendererContext.Provider>
    )

    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/settings')
    expect(screen.getByText('not allowed to read the home screen')).toBeTruthy()
  })
})

describe('the first run', () => {
  test('says it is setting up, makes each default app ready, then writes the default home screen once', async () => {
    const store = homeScreenStore(Option.none())
    const requests = stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest />)

    expect((await screen.findByRole('status')).textContent).toBe('Setting up your home screen…')
    await screen.findByRole('link', { name: 'Wildflower Medications' })

    expect(store.storedHomeScreen()).toEqual(Option.some(DEFAULT_HOME_SCREEN))
    expect(sent(requests).filter((request) => !request.startsWith('GET /authorization'))).toEqual([
      'GET /Basic',
      ...defaultApps.map(() => 'POST /authorization/register'),
      'POST /Basic',
    ])
  })

  test('never runs once a home screen exists', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(plots)])))
    const requests = stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest />)

    await screen.findByRole('link', { name: 'Wildflower Plots' })
    expect(sent(requests).filter((request) => request.startsWith('POST'))).toEqual([])
  })

  test('passes over an app the server won’t add: its tile says it needs adding', async () => {
    const store = homeScreenStore(Option.none())
    stubCatalogAndServer([], (request) =>
      request.method === 'POST' &&
      softwareIdSentIn(request.body).pipe(
        Option.exists(({ software_id: softwareId }) => softwareId === medications.id)
      )
        ? Response.json({ error: 'invalid_client_metadata' }, { status: 400 })
        : server(store, [medications])(request)
    )
    renderWithQueryClient(<HomeUnderTest />)

    await screen.findByRole('link', { name: 'Wildflower Plots' })
    await waitFor(() => {
      expect(shownTileOf('Wildflower Medications')).toEqual({
        note: 'Not added to your server yet. Tap to add it.',
        opens: 'button',
      })
    })
    expect(store.storedHomeScreen()).toEqual(Option.some(DEFAULT_HOME_SCREEN))
  })

  test('on a server with no registration endpoint, says it is too old and writes nothing', async () => {
    const store = homeScreenStore(Option.none())
    const requests = stubCatalogAndServer([], (request) =>
      Option.getOrElse(store.answer(request), () => new Response(null, { status: 404 }))
    )
    renderWithQueryClient(<HomeUnderTest />)

    expect((await screen.findByRole('alert')).textContent).toBe(
      'This server is too old for this version of the launcher. Update the server, then come back.'
    )
    expect(store.storedHomeScreen()).toEqual(Option.none())
    expect(sent(requests)).toEqual(['GET /Basic', 'POST /authorization/register'])
  })
})

describe('a home screen that can’t be read', () => {
  test('is said plainly, and replaced only once a new one is confirmed', async () => {
    const unreadable = {
      ...homeScreenResourceOf(SERVER_ORIGIN, DEFAULT_HOME_SCREEN),
      extension: [
        {
          url: 'https://launcher.wildflowerhealth.io/home-screen',
          valueString: '{"version":2,"tiles":[]}',
        },
      ],
      id: 'home',
      meta: { versionId: '1' },
    }
    const store = homeScreenStore(Option.some(unreadable))
    stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest />)

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your home screen couldn’t be read'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start a new home screen' }))
    const dialog = screen.getByRole('dialog')
    expect(store.storedHomeScreen()).toEqual(Option.none())
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start a new home screen' }))

    await screen.findByRole('link', { name: 'Wildflower Medications' })
    expect(store.storedHomeScreen()).toEqual(Option.some(DEFAULT_HOME_SCREEN))
  })
})

describe('tiles', () => {
  test('show each entry by what it is and where its app stands', async () => {
    const store = homeScreenStore(
      Option.some(HomeScreen.make([entryOf(medications), entryOf(plots), clinic, goneApp]))
    )
    stubCatalogAndServer([], server(store, [plots]))
    renderWithQueryClient(<HomeUnderTest />)

    await waitFor(() => {
      expect(
        ['Wildflower Medications', 'Wildflower Plots', 'My clinic', 'An app no longer listed'].map(
          shownTileOf
        )
      ).toEqual([
        { note: null, opens: 'link' },
        { note: 'Not added to your server yet. Tap to add it.', opens: 'button' },
        { note: 'Book a visit', opens: 'link' },
        { note: 'app-catalog.wildflowerhealth.io no longer lists it.', opens: 'nothing' },
      ])
    })
    expect([
      within(tileOf('Wildflower Medications')).getByRole('link').getAttribute('href'),
      within(tileOf('My clinic')).getByRole('link').getAttribute('href'),
    ]).toEqual([`/home/launch/${medications.id}`, 'https://clinic.example/book'])
  })

  test('a tile that needs adding asks first, then adds the app to the server', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(plots)])))
    const requests = stubCatalogAndServer([], server(store, [plots]))
    renderWithQueryClient(<HomeUnderTest />)

    fireEvent.click(await screen.findByRole('button', { name: 'Add Wildflower Plots' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading').textContent).toBe('Add Wildflower Plots?')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }))

    const opened = await screen.findByRole('link', { name: 'Wildflower Plots' })
    await waitFor(() => {
      expect(document.activeElement).toBe(opened)
    })
    expect(sent(requests).filter((request) => !request.startsWith('GET'))).toEqual([
      'POST /authorization/register',
    ])
    expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([entryOf(plots)])))
  })

  test('an add the server refuses says why above the tiles, and the tile still asks', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(plots)])))
    stubCatalogAndServer([], (request) =>
      request.method === 'POST'
        ? Response.json(
            {
              error: 'invalid_client_metadata',
              error_description: 'software_id is held by another client',
            },
            { status: 400 }
          )
        : server(store, [plots])(request)
    )
    renderWithQueryClient(<HomeUnderTest />)

    fireEvent.click(await screen.findByRole('button', { name: 'Add Wildflower Plots' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add' }))

    const notice = await screen.findByRole('alert')
    expect(Array.map([...notice.querySelectorAll('p')], (line) => line.textContent)).toEqual([
      'Your server wouldn’t add it: something already on your server conflicts with this app’s catalog entry.',
      'Your server said: software_id is held by another client',
    ])
    expect(shownTileOf('Wildflower Plots').opens).toBe('button')
  })

  test('an app no catalog lists can be removed from the home screen', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(medications), goneApp])))
    stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest />)

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Remove An app no longer listed from home screen',
      })
    )

    await waitFor(() => {
      expect(screen.queryByText('An app no longer listed')).toBeNull()
    })
    expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([entryOf(medications)])))
  })
})

describe('arranging', () => {
  test('removes a tile from the home screen, one write, keeping the app added, and focuses the next', async () => {
    const store = homeScreenStore(
      Option.some(HomeScreen.make([entryOf(medications), entryOf(plots), clinic]))
    )
    const requests = stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest editing />)

    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove Wildflower Medications from home screen' })
    )

    await waitFor(() => {
      expect(document.activeElement?.getAttribute('aria-label')).toBe(
        'Remove Wildflower Plots from home screen'
      )
    })
    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(HomeScreen.make([entryOf(plots), clinic]))
      )
    })
    expect(sent(requests).filter((request) => !request.startsWith('GET'))).toEqual([
      'PUT /Basic/home',
    ])
  })

  test('a change made elsewhere first is not written over: the newer home screen shows, and why', async () => {
    const store = homeScreenStore(
      Option.some(HomeScreen.make([entryOf(medications), entryOf(plots)]))
    )
    stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest editing />)
    await screen.findByRole('button', { name: 'Remove Wildflower Medications from home screen' })

    store.changeElsewhere(HomeScreen.make([entryOf(plots), clinic]))
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove Wildflower Medications from home screen' })
    )

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your change wasn’t saved: your home screen was changed somewhere else, so this is how it is now.'
    )
    await screen.findByText('My clinic')
    expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([entryOf(plots), clinic])))
  })
})

describe('a launch that didn’t open its app', () => {
  test('shows the server’s outcome under a plain sentence', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(medications)])))
    stubCatalogAndServer([], server(store))
    renderWithQueryClient(
      <HomeUnderTest
        launchError={encodeLaunchError({
          error: 'SetContextRefused',
          appName: 'Wildflower Medications',
          serverSaid: 'The app with this `appID` is disabled on this server.',
        })}
      />
    )

    const notice = await screen.findByRole('alert')
    expect(Array.map([...notice.querySelectorAll('p')], (line) => line.textContent)).toEqual([
      'Your server wouldn’t open Wildflower Medications.',
      'Your server said: The app with this `appID` is disabled on this server.',
    ])
  })

  test('on a server with no $set-context, says it is too old in place of the tiles', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(medications)])))
    stubCatalogAndServer([], server(store))
    renderWithQueryClient(
      <HomeUnderTest launchError={encodeLaunchError({ error: 'ServerTooOld' })} />
    )

    expect((await screen.findByRole('alert')).textContent).toContain('This server is too old')
    expect(screen.queryByText('Wildflower Medications')).toBeNull()
  })
})
