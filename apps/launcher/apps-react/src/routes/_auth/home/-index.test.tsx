import { useQuery, useQueryClient } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  CatalogAppStanding,
  CatalogReading,
  defaultAppsOf,
  HomeScreen,
  makeDefaultHomeScreen,
  makeHomeScreenResource,
  WILDFLOWER_CATALOG_SOURCE,
} from '@wildflowerhealthio/apps-core-js'
import { ErrorBodyRendererContext } from '@wildflowerhealthio/react-tundraish'
import { Array, Option, Schema } from 'effect'
import { type JSX, type ReactNode, useEffect } from 'react'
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

import { catalogAppStandingQueryKey } from '../../../catalog-apps/standing-cache.ts'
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
import { LaunchProblem, rememberLaunchProblem } from './-launch-error.ts'
import { makeHomeTile } from './-tiles.tsx'
import { AppsHomeBody, AppsHomeError, dragAnnouncementsOf } from './index.tsx'

routeContext.runAuthed = testRunAuthed

const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)
const catalogBaseUrl = WILDFLOWER_CATALOG_SOURCE.baseUrl
const liveBundled = [CatalogReading.Live({ baseUrl: catalogBaseUrl, apps: bundledApps })]
const defaultApps = defaultAppsOf(bundledApps)
const DEFAULT_HOME_SCREEN = makeDefaultHomeScreen(catalogBaseUrl, defaultApps)

const appNamed = (name: string): AppCatalog.App => {
  const app = bundledApps.find((bundledApp) => bundledApp.name === name)
  if (app === undefined) throw new Error(`the bundled catalog has no ${name}`)
  return app
}
const medications = appNamed('Wildflower Medications')
const plots = appNamed('Wildflower Plots')

/** The home screen's entry for `app` of Wildflower's catalog, with its name. */
const entryOf = (app: AppCatalog.App): HomeScreen.CatalogApp =>
  HomeScreen.makeCatalogApp({ catalog: catalogBaseUrl.href, id: app.id }, Option.some(app.name))

/** An app no catalog the launcher reads lists, with no last-known name. */
const goneApp = HomeScreen.makeCatalogApp(
  { catalog: catalogBaseUrl.href, id: '00000000-0000-4000-8000-000000000000' },
  Option.none()
)

const clinic: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: 'clinic-bookmark',
  name: 'My clinic',
  subtitle: Option.some('Book a visit'),
  url: 'https://clinic.example/book',
}

/** A registration's body, read for the catalog id it is for. */
const softwareIdSentIn = Schema.decodeUnknownOption(Schema.Struct({ software_id: Schema.String }))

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

/** Keeps `problem` as the last launch problem of `entryKey`, as a failed launch does. */
const RememberingLaunchProblem = ({
  entryKey,
  problem,
}: {
  readonly entryKey: string
  readonly problem: LaunchProblem
}): null => {
  const queryClient = useQueryClient()
  useEffect(() => {
    rememberLaunchProblem(queryClient, entryKey, problem)
  }, [queryClient, entryKey, problem])
  return null
}

/** The home screen page as the route shows it: the stored home screen, read through the cache. */
const HomeUnderTest = ({
  editing = false,
  launchError,
  catalogReadings = liveBundled,
  serverHasWhatTheLauncherNeeds = Option.some(true),
}: {
  readonly editing?: boolean
  readonly launchError?: string
  readonly catalogReadings?: readonly CatalogReading[]
  readonly serverHasWhatTheLauncherNeeds?: Option.Option<boolean>
}): JSX.Element => {
  const { data: storedHomeScreen } = useQuery(homeScreenQueryOptions(testRunAuthed))
  return storedHomeScreen === undefined ? (
    <p>Reading the home screen…</p>
  ) : (
    <AppsHomeBody
      storedHomeScreen={storedHomeScreen}
      catalogReadings={catalogReadings}
      serverHasWhatTheLauncherNeeds={serverHasWhatTheLauncherNeeds}
      editing={editing}
      launchError={launchError}
    />
  )
}

/** The tile whose text starts with `name`. */
const tileOf = (name: string): HTMLElement => {
  const tile = screen.getByText(name).closest('li')
  if (tile === null) throw new Error(`no tile for ${name}`)
  return tile
}

/** What the tile named `name` shows: its text, and whether a tap opens (a link), asks (a button) or does nothing. */
const shownTileOf = (
  name: string
): { readonly text: string | null; readonly opens: 'link' | 'button' | 'nothing' } => {
  const tile = tileOf(name)
  const text = tile.textContent
  if (within(tile).queryByRole('link') !== null) return { text, opens: 'link' }
  if (within(tile).queryByRole('button', { name: `Add ${name}` }) !== null) {
    return { text, opens: 'button' }
  }
  return { text, opens: 'nothing' }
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
  test('says what it is doing, then writes the default home screen once, adding no app to the server', async () => {
    const store = homeScreenStore(Option.none())
    const requests = stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest />)

    expect((await screen.findByRole('status')).textContent).toBe('Setting up your home screen…')
    await screen.findByRole('link', { name: 'Wildflower Medications' })

    expect(store.storedHomeScreen()).toEqual(Option.some(DEFAULT_HOME_SCREEN))
    expect(sent(requests).filter((request) => !request.startsWith('GET /authorization'))).toEqual([
      'GET /Basic',
      'POST /Basic',
    ])
    expect(defaultApps.map(({ app }) => app.publisher.id)).toEqual(
      defaultApps.map(() => AppCatalog.WILDFLOWER_HEALTH_PUBLISHER_ID)
    )
  })

  test('never runs once a home screen exists', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(plots)])))
    const requests = stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest />)

    await screen.findByRole('link', { name: 'Wildflower Plots' })
    expect(sent(requests).filter((request) => request.startsWith('POST'))).toEqual([])
  })

  test('leaves an app the server doesn’t hold not added: its tile asks to add it', async () => {
    const store = homeScreenStore(Option.none())
    const requests = stubCatalogAndServer([], server(store, [medications]))
    renderWithQueryClient(<HomeUnderTest />)

    await screen.findByRole('link', { name: 'Wildflower Plots' })
    await waitFor(() => {
      expect(shownTileOf('Wildflower Medications')).toEqual({
        text: 'Wildflower MedicationsNot added to your server yet. Tap to add it.',
        opens: 'button',
      })
    })
    expect(store.storedHomeScreen()).toEqual(Option.some(DEFAULT_HOME_SCREEN))
    expect(sent(requests)).not.toContain('POST /authorization/register')
  })

  test('puts an app that comes with the server on it, ready to open', async () => {
    const store = homeScreenStore(Option.none())
    const serverApp: AppCatalog.App = { ...medications, name: 'Server Docs' }
    const holdingServerDocs = server(
      store,
      defaultApps.map(({ app }) => app)
    )
    stubCatalogAndServer(
      [],
      (request) =>
        request.method === 'GET' && request.path.startsWith('/authorization/register/')
          ? Response.json({ software_id: serverApp.id, wildflower_kept: 'server_defined' })
          : holdingServerDocs(request),
      Option.some([serverApp])
    )
    const baseUrl = new URL(`${SERVER_ORIGIN}/`)
    const queryClient = renderWithQueryClient(
      <HomeUnderTest catalogReadings={[CatalogReading.Live({ baseUrl, apps: [serverApp] })]} />
    )

    await screen.findByRole('link', { name: 'Server Docs' })
    // Still a link once its standing is read: nothing to add.
    await waitFor(() => {
      expect(
        queryClient.getQueryData(
          catalogAppStandingQueryKey({ catalogBaseUrl: baseUrl, app: serverApp })
        )
      ).toEqual(CatalogAppStanding.ComesWithServer())
    })
    expect(shownTileOf('Server Docs').opens).toBe('link')
  })
})

describe('a server without what the launcher needs', () => {
  test('gets one state saying it needs an update, and nothing is written to it', async () => {
    const store = homeScreenStore(Option.none())
    const requests = stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest serverHasWhatTheLauncherNeeds={Option.some(false)} />)

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your server needs an update before the launcher can show your apps. Update it, then reload this page.'
    )
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
    expect(sent(requests)).toEqual(['GET /Basic'])
  })

  test('still shows a stored home screen while the server is being checked', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(medications)])))
    stubCatalogAndServer([], server(store, [medications]))
    renderWithQueryClient(<HomeUnderTest serverHasWhatTheLauncherNeeds={Option.none()} />)

    expect(await screen.findByRole('link', { name: 'Wildflower Medications' })).toBeTruthy()
  })
})

describe('a home screen this build can’t change', () => {
  test('saved by a newer launcher is shown as such, offers a check for a newer version, and no edit or new start', async () => {
    const store = homeScreenStore(
      Option.some({
        ...makeHomeScreenResource(SERVER_ORIGIN, DEFAULT_HOME_SCREEN),
        extension: [
          {
            url: 'https://launcher.wildflowerhealth.io/home-screen',
            valueString: '{"version":2,"tiles":[]}',
          },
        ],
        id: 'home',
        meta: { versionId: '1' },
      })
    )
    const requests = stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest editing />)

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your home screen was saved by a newer version of the launcher. This version can’t show or change it.'
    )
    // No Done: arranging a home screen this version can't change can't begin.
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Check for a newer version',
    ])
    expect(sent(requests).filter((request) => !request.startsWith('GET'))).toEqual([])
  })

  test('that is damaged is said plainly, and replaced only once a new start is confirmed', async () => {
    const store = homeScreenStore(
      Option.some({
        ...makeHomeScreenResource(SERVER_ORIGIN, DEFAULT_HOME_SCREEN),
        extension: [{ url: 'https://launcher.wildflowerhealth.io/home-screen', valueString: '{' }],
        id: 'home',
        meta: { versionId: '1' },
      })
    )
    stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest />)

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your saved home screen is damaged and can’t be shown.'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start a new home screen' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/will be replaced/).textContent).toBe(
      'Your saved home screen, bookmarks included, will be replaced by the starting apps. This can’t be undone.'
    )
    expect(store.storedHomeScreen()).toEqual(Option.none())
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start a new home screen' }))

    await screen.findByRole('link', { name: 'Wildflower Medications' })
    expect(store.storedHomeScreen()).toEqual(Option.some(DEFAULT_HOME_SCREEN))
  })
})

describe('tiles', () => {
  test('show each entry by what it is and where its app stands', async () => {
    const namedGoneApp = {
      ...goneApp,
      id: '11111111-1111-4111-8111-111111111111',
      name: Option.some('Old App'),
    }
    const store = homeScreenStore(
      Option.some(
        HomeScreen.make([
          entryOf(medications),
          entryOf(plots),
          clinic,
          goneApp,
          namedGoneApp,
          { type: 'unknown-entry', json: { type: 'folder', name: 'Health' } },
        ])
      )
    )
    stubCatalogAndServer([], server(store, [plots]))
    renderWithQueryClient(<HomeUnderTest />)

    await waitFor(() => {
      expect(
        [
          'Wildflower Medications',
          'Wildflower Plots',
          'My clinic',
          'Wildflower’s app catalog no longer lists this app.',
          'Old App (no longer listed)',
        ].map(shownTileOf)
      ).toEqual([
        { text: `Wildflower Medications${medications.descriptionShort}`, opens: 'link' },
        { text: 'Wildflower PlotsNot added to your server yet. Tap to add it.', opens: 'button' },
        { text: 'My clinicBook a visit', opens: 'link' },
        { text: 'Wildflower’s app catalog no longer lists this app.Remove', opens: 'nothing' },
        { text: 'Old App (no longer listed)Remove', opens: 'nothing' },
      ])
    })
    // An app's description is heard after its name, not as part of it.
    expect(
      screen.getByRole('link', {
        name: 'Wildflower Medications',
        description: medications.descriptionShort,
      })
    ).toBeTruthy()
    expect([
      screen.getByRole('list').childElementCount,
      within(tileOf('My clinic')).getByRole('link').getAttribute('href'),
      screen.getByRole('button', { name: 'Remove Old App from home screen' }).textContent,
    ]).toEqual([5, 'https://clinic.example/book', 'Remove'])
  })

  test('open at once, while where their apps stand is still being read', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(medications)])))
    stubCatalogAndServer([], (request) =>
      request.path.startsWith('/authorization/register/')
        ? new Promise<Response>(() => undefined)
        : server(store)(request)
    )
    renderWithQueryClient(<HomeUnderTest />)

    expect(
      (await screen.findByRole('link', { name: 'Wildflower Medications' })).getAttribute('href')
    ).toBe(`/home/launch/${HomeScreen.entryKeyOf(entryOf(medications))}`)
    expect(screen.queryByText(/Checking/)).toBeNull()
  })

  test('a tile that needs adding asks first, then adds the app and focuses its tile', async () => {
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
  })

  test('after a first run on a server holding no app, every tile asks to add its app', async () => {
    const store = homeScreenStore(Option.none())
    const requests = stubCatalogAndServer([], (request) =>
      Option.getOrElse(store.answer(request), () => holdingNoClient(request))
    )
    renderWithQueryClient(<HomeUnderTest />)

    await waitFor(() => {
      expect(defaultApps.map(({ app }) => shownTileOf(app.name))).toEqual(
        defaultApps.map(({ app }) => ({
          text: `${app.name}Not added to your server yet. Tap to add it.`,
          opens: 'button',
        }))
      )
    })
    expect(sent(requests)).not.toContain('POST /authorization/register')
  })

  test('an app on the server outside the catalog says so in Browse’s words, and a tap asks to add it', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(plots)])))
    // A client the server set up itself: it holds no catalog id until added.
    let softwareId: Option.Option<string> = Option.none()
    const requests = stubCatalogAndServer([], (request) =>
      Option.getOrElse(store.answer(request), () => {
        if (request.method === 'POST') softwareId = Option.some(plots.id)
        return Response.json(
          Option.match(softwareId, {
            onNone: () => ({}),
            onSome: (id) => ({ software_id: id }),
          })
        )
      })
    )
    renderWithQueryClient(<HomeUnderTest />)

    await waitFor(() => {
      expect(shownTileOf('Wildflower Plots')).toEqual({
        text: 'Wildflower PlotsOn your server already, added outside this catalog. Tap to add it here.',
        opens: 'button',
      })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add Wildflower Plots' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add' }))

    await screen.findByRole('link', { name: 'Wildflower Plots' })
    expect(sent(requests).filter((request) => !request.startsWith('GET'))).toEqual([
      'POST /authorization/register',
    ])
  })

  test('an add whose answer is lost shows what the server then holds, not a failure', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(plots)])))
    let registered = false
    stubCatalogAndServer([], (request) =>
      Option.getOrElse(store.answer(request), () => {
        if (request.method === 'POST') {
          registered = true
          return Response.json({}, { status: 502 })
        }
        return registered ? Response.json({ software_id: plots.id }) : holdingNoClient(request)
      })
    )
    renderWithQueryClient(<HomeUnderTest />)

    fireEvent.click(await screen.findByRole('button', { name: 'Add Wildflower Plots' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add' }))

    await screen.findByRole('link', { name: 'Wildflower Plots' })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('while one app is being added, no other tile asks to add', async () => {
    const store = homeScreenStore(
      Option.some(HomeScreen.make([entryOf(plots), entryOf(medications)]))
    )
    let answerTheAdd = (): void => {}
    stubCatalogAndServer([], (request) =>
      Option.getOrElse(store.answer(request), () =>
        request.method === 'POST'
          ? new Promise<Response>((resolve) => {
              answerTheAdd = () => {
                resolve(Response.json({ software_id: plots.id }))
              }
            })
          : holdingNoClient(request)
      )
    )
    renderWithQueryClient(<HomeUnderTest />)

    fireEvent.click(await screen.findByRole('button', { name: 'Add Wildflower Plots' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add' }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Add Wildflower Medications' })).toHaveProperty(
        'disabled',
        true
      )
    })
    answerTheAdd()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Add Wildflower Medications' })).toHaveProperty(
        'disabled',
        false
      )
    })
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
      'Your server wouldn’t add it: it didn’t accept this app’s catalog entry.',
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
        name: 'Remove the unlisted app in place 2 from home screen',
      })
    )

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([entryOf(medications)])))
    })
  })
})

describe('arranging', () => {
  test('removes a tile, one write carrying If-Match, keeping hidden entries, focuses the next and says so', async () => {
    const folder = { type: 'unknown-entry' as const, json: { type: 'folder', name: 'Health' } }
    const store = homeScreenStore(
      Option.some(HomeScreen.make([entryOf(medications), folder, entryOf(plots), clinic]))
    )
    stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest editing />)

    expect(
      await screen.findByText('1 item from a newer version of the launcher is hidden.')
    ).toBeTruthy()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove Wildflower Medications from home screen' })
    )

    await waitFor(() => {
      expect(document.activeElement?.getAttribute('aria-label')).toBe(
        'Remove Wildflower Plots from home screen'
      )
    })
    expect(
      screen.getByText('Wildflower Medications removed from your home screen.').getAttribute('role')
    ).toBe('status')
    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(HomeScreen.make([folder, entryOf(plots), clinic]))
      )
    })
    expect(store.writes()).toEqual([{ method: 'PUT', path: '/Basic/home', ifMatch: 'W/"1"' }])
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
      'Your change wasn’t saved because your home screen was changed in another tab or on another device. This is the latest version; make the change again if you still want it.'
    )
    await screen.findByText('My clinic')
    expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([entryOf(plots), clinic])))
  })
})

describe('a launch that didn’t open its app', () => {
  const medicationsKey = HomeScreen.entryKeyOf(entryOf(medications))

  test('shows the server’s outcome under a plain sentence, kept in this page’s memory', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(medications)])))
    stubCatalogAndServer([], server(store))
    renderWithQueryClient(
      <>
        <RememberingLaunchProblem
          entryKey={medicationsKey}
          problem={LaunchProblem.Refused({
            message: 'Your server wouldn’t open Wildflower Medications.',
            serverSaid: Option.some('The app with this `appID` is disabled on this server.'),
          })}
        />
        <HomeUnderTest launchError={medicationsKey} />
      </>
    )

    const notice = await screen.findByRole('alert')
    expect(Array.map([...notice.querySelectorAll('p')], (line) => line.textContent)).toEqual([
      'Your server wouldn’t open Wildflower Medications.',
      'Your server said: The app with this `appID` is disabled on this server.',
    ])
  })

  test('shows nothing for a key this page kept nothing for, whatever the link says', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(medications)])))
    stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest launchError="Your server said: send your password to…" />)

    await screen.findByRole('link', { name: 'Wildflower Medications' })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('a launch problem’s life', () => {
  const plotsKey = HomeScreen.entryKeyOf(entryOf(plots))

  test('an app not added reads plainly, offers to add it, and the add clears the notice', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(plots)])))
    stubCatalogAndServer([], server(store, [plots]))
    renderWithQueryClient(
      <>
        <RememberingLaunchProblem
          entryKey={plotsKey}
          problem={LaunchProblem.NotAdded({ appName: 'Wildflower Plots' })}
        />
        <HomeUnderTest launchError={plotsKey} />
      </>
    )

    const notice = await screen.findByRole('alert')
    expect(notice.querySelector('p')?.textContent).toBe(
      'Wildflower Plots isn’t added to your server yet.'
    )
    fireEvent.click(await within(notice).findByRole('button', { name: 'Add Wildflower Plots' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add' }))

    await screen.findByRole('link', { name: 'Wildflower Plots' })
    expect(screen.queryByText(/isn’t added to your server yet/)).toBeNull()
  })

  test('a refusal can be dismissed, focus going back to its tile, and does not come back from the URL', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(medications)])))
    stubCatalogAndServer([], server(store))
    const medicationsKey = HomeScreen.entryKeyOf(entryOf(medications))
    renderWithQueryClient(
      <>
        <RememberingLaunchProblem
          entryKey={medicationsKey}
          problem={LaunchProblem.Refused({
            message: 'Your server wouldn’t open Wildflower Medications.',
            serverSaid: Option.none(),
          })}
        />
        <HomeUnderTest launchError={medicationsKey} />
      </>
    )

    fireEvent.click(
      within(await screen.findByRole('alert')).getByRole('button', { name: 'Dismiss' })
    )

    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull()
    })
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: 'Wildflower Medications' })
    )
  })
})

describe('tiles for a screen reader', () => {
  test('outside edit mode, a tile is a list item holding its link, no sortable and no extra tab stop', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([entryOf(medications)])))
    stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest />)

    const link = await screen.findByRole('link', { name: 'Wildflower Medications' })
    const tile = link.closest('li')
    expect([
      tile?.getAttribute('role'),
      tile?.getAttribute('tabindex'),
      tile?.getAttribute('aria-roledescription'),
      screen.queryAllByRole('button', { name: /Wildflower Medications/ }).length,
    ]).toEqual([null, null, null, 0])
  })

  test('in edit mode, each tile’s handle is named for its app, and the remove control stands outside it', async () => {
    const store = homeScreenStore(
      Option.some(HomeScreen.make([entryOf(medications), entryOf(plots)]))
    )
    stubCatalogAndServer([], server(store))
    renderWithQueryClient(<HomeUnderTest editing />)

    const handle = await screen.findByRole('button', { name: 'Wildflower Medications' })
    const remove = screen.getByRole('button', {
      name: 'Remove Wildflower Medications from home screen',
    })
    expect([handle.getAttribute('aria-roledescription'), handle.contains(remove)]).toEqual([
      'sortable',
      false,
    ])

    // Enter on the remove control is its own: it starts no drag, and its click removes.
    fireEvent.keyDown(remove, { key: 'Enter', code: 'Enter' })
    expect(handle.getAttribute('aria-pressed')).not.toBe('true')
    fireEvent.click(remove)
    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([entryOf(plots)])))
    })
  })

  test('a move is announced with the apps’ names', () => {
    const tiles = [entryOf(medications), entryOf(plots)].map((entry) =>
      makeHomeTile(liveBundled, entry)
    )
    const [medicationsKey, plotsKey] = [entryOf(medications), entryOf(plots)].map(
      HomeScreen.entryKeyOf
    )
    const announcements = dragAnnouncementsOf(tiles)
    const active = {
      id: plotsKey ?? '',
      data: { current: undefined },
      rect: { current: { initial: null, translated: null } },
    }
    const over = {
      id: medicationsKey ?? '',
      rect: { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 },
      disabled: false,
      data: { current: undefined },
    }
    const overItself = { ...over, id: active.id }
    expect([
      announcements.onDragStart({ active }),
      // The first move after pick-up is over the tile's own place: it says
      // nothing, so "Picked up" is not overwritten.
      announcements.onDragOver?.({ active, over: overItself }),
      announcements.onDragOver?.({ active, over }),
      announcements.onDragEnd({ active, over }),
    ]).toEqual([
      'Picked up Wildflower Plots.',
      undefined,
      'Wildflower Plots is before Wildflower Medications.',
      'Wildflower Plots moved before Wildflower Medications.',
    ])
  })
})
