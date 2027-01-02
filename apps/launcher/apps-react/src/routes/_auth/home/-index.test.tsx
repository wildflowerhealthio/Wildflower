// oxlint-disable import/max-dependencies -- the page under test is composed here as its route and layout compose it
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  HomeScreen,
  HomeTile,
  makeHomeScreenResource,
  type SetUpApp,
} from '@wildflowerhealthio/apps-core-js'
import { ErrorBodyRendererContext } from '@wildflowerhealthio/react-tundraish'
import { isInsufficientScopeBody } from '@wildflowerhealthio/shared-structures-core/http-api-definition'
import { Array, Option, Schema } from 'effect'
import { type JSX, type ReactNode, useEffect, useState } from 'react'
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
import { PickedLaunchPatientProvider } from '../../../launch-patient/picked-launch-patient-provider.tsx'
import { useServerHasWhatTheLauncherNeeds } from '../../../server-support-query.ts'
import {
  readSetUpAppsUnlessServerNeedsUpdate,
  SET_UP_APPS_QUERY_KEY,
  useSetUpAppsReading,
} from '../../../set-up-apps/set-up-apps-query.ts'
import {
  advertisingEverything,
  APP_CATALOG,
  FIRST_HOME_SCREEN,
  type HomeScreenStore,
  homeScreenStore,
  listingClients,
  listingPatients,
  renderWithQueryClient,
  SERVER_DOCS,
  SERVER_ORIGIN,
  type ServerAnswer,
  type ServerRequest,
  serverCatalogSetUpApps,
  servingNothingElse,
  servingServerCatalog,
  stubServer,
  testRunAuthed,
} from '../../../stub-server.test-helpers.tsx'
import { LaunchProblem, rememberLaunchProblem, SET_UP_APPS_UNREAD } from './-launch-error.ts'
import { AppsHomeBody, AppsHomeError, dragAnnouncementsOf } from './index.tsx'

routeContext.runAuthed = testRunAuthed

const appCatalog = HomeScreen.makeApp(APP_CATALOG.softwareId)
const serverDocs = HomeScreen.makeApp(SERVER_DOCS.softwareId)
/** An app on the home screen that is set up on the server no longer. */
const gone = HomeScreen.makeApp('3c9e3d4a-0b1f-4c2d-8e5f-6a7b8c9d0e1f')

const clinic: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: 'clinic-bookmark',
  name: 'My clinic',
  subtitle: Option.some('Book a visit'),
  url: 'https://clinic.example/book',
}

/**
 * A server holding the home screen `store` keeps, listing the clients of
 * `setUpApps` (what `setUpAppsNow` gives, read at each request) and the
 * `patients` it holds, and serving its own catalog.
 */
const server =
  (
    store: HomeScreenStore,
    setUpAppsNow: () => readonly SetUpApp[] = () => serverCatalogSetUpApps,
    patients: readonly object[] = []
  ): ServerAnswer =>
  (request) =>
    store.answer(request).pipe(
      Option.orElse(() => listingClients(setUpAppsNow())(request)),
      Option.orElse(() => listingPatients(patients)(request)),
      Option.orElse(() => servingServerCatalog(request)),
      Option.getOrElse(() => servingNothingElse(request))
    )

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

/**
 * The home screen page as the route shows it: the stored home screen and
 * the apps set up on the server, read through the cache, the launch that
 * last failed kept as the route keeps `?launchError`, and the pick of a
 * patient held as the home layout holds it. While the apps
 * set up can't be read, the page keeps its bookmarks, and says so above them
 * with a way to read the apps again.
 */
const HomeUnderTest = ({
  editing = false,
  launchError: firstLaunchError,
  serverHasWhatTheLauncherNeeds = Option.some(true),
}: {
  readonly editing?: boolean
  readonly launchError?: string
  readonly serverHasWhatTheLauncherNeeds?: Option.Option<boolean>
}): JSX.Element => {
  const { data: storedHomeScreen } = useQuery(homeScreenQueryOptions(testRunAuthed))
  const setUpAppsOnPage = useSetUpAppsReading()
  const [launchError, setLaunchError] = useState(firstLaunchError)
  return storedHomeScreen === undefined ? (
    <p>Reading the home screen…</p>
  ) : (
    <PickedLaunchPatientProvider fhirBaseUrl={SERVER_ORIGIN}>
      <AppsHomeBody
        storedHomeScreen={storedHomeScreen}
        setUpAppsOnPage={setUpAppsOnPage}
        serverHasWhatTheLauncherNeeds={serverHasWhatTheLauncherNeeds}
        editing={editing}
        launchError={launchError}
        onLaunchResult={(failedEntryKey) => {
          setLaunchError(Option.getOrUndefined(failedEntryKey))
        }}
      />
    </PickedLaunchPatientProvider>
  )
}

/** {@link HomeUnderTest}, told what its server has as the route tells it: from what the server advertises. */
const HomeHearingOfItsServer = (): JSX.Element => {
  const serverSupport = useServerHasWhatTheLauncherNeeds()
  return <HomeUnderTest serverHasWhatTheLauncherNeeds={Option.fromNullable(serverSupport.data)} />
}

/**
 * How long the apps set up may take to be said unreadable: a failed read is
 * tried once more, after TanStack's first backoff of a second.
 */
const GIVES_UP_WITHIN_MS = 3000

/** The tile whose text starts with `name`. */
const tileOf = (name: string): HTMLElement => {
  const tile = screen.getByText(name).closest('li')
  if (tile === null) throw new Error(`no tile for ${name}`)
  return tile
}

/** The names the tiles show, in order: the home screen's entries, not the offers above them. */
const tileNames = (): readonly (string | null)[] =>
  screen
    .getAllByRole('listitem')
    .filter((item) => item.dataset['entryKey'] !== undefined)
    .map((tile) => tile.querySelector('[class*="tiles__name"]')?.textContent ?? null)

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
  window.sessionStorage.clear()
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
  test('says what it is doing, then writes the set-up apps the server’s own catalog lists, once', async () => {
    const store = homeScreenStore(Option.none())
    const requests = stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest />)

    expect((await screen.findByRole('status')).textContent).toBe('Setting up your home screen…')
    await screen.findByRole('link', { name: 'Wildflower Server Docs' })

    expect(store.storedHomeScreen()).toEqual(Option.some(FIRST_HOME_SCREEN))
    expect(tileNames()).toEqual(['Wildflower App Catalog', 'Wildflower Server Docs'])
    expect(sent(requests).filter((request) => !request.startsWith('GET'))).toEqual(['POST /Basic'])
  })

  test('reads the server’s own catalog with no credentials, and nothing from the public catalog', async () => {
    const store = homeScreenStore(Option.none())
    const requests = stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest />)

    await screen.findByRole('link', { name: 'Wildflower Server Docs' })

    expect(
      requests
        .filter(({ path }) => path === '/apps')
        .map(({ url, omitsCredentials, headers }) => ({
          url: url.href,
          omitsCredentials,
          authorization: headers.get('authorization'),
        }))
    ).toEqual([{ url: `${SERVER_ORIGIN}/apps`, omitsCredentials: true, authorization: null }])
    expect([
      requests.every(({ url }) => url.origin === SERVER_ORIGIN),
      requests.map(({ url }) => url.href).includes(AppCatalog.CATALOG_URL),
    ]).toEqual([true, false])
  })

  test('leaves off an app the server’s own catalog lists that isn’t set up', async () => {
    const store = homeScreenStore(Option.none())
    stubServer(server(store, () => [SERVER_DOCS]))
    renderWithQueryClient(<HomeUnderTest />)

    await screen.findByRole('link', { name: 'Wildflower Server Docs' })

    expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([serverDocs])))
  })

  test('never runs once a home screen exists', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([serverDocs])))
    const requests = stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest />)

    await screen.findByRole('link', { name: 'Wildflower Server Docs' })
    expect(sent(requests).filter((request) => !request.startsWith('GET'))).toEqual([])
  })
})

describe('a sign-in without the scope to read the list of clients', () => {
  /** Home over `store`, the list refused for its scope, and the app's renderer naming the scope. */
  const renderWithoutScope = (store: HomeScreenStore): void => {
    stubServer((request) =>
      request.path === '/authorization/clients'
        ? Response.json(
            { error: 'InsufficientScope', missingScopes: ['wildflower/Client.r'] },
            { status: 403 }
          )
        : server(store)(request)
    )
    renderWithQueryClient(
      <ErrorBodyRendererContext.Provider
        value={(error) =>
          isInsufficientScopeBody(error) ? (
            <p role="alert">asks for {error.missingScopes.join(', ')}</p>
          ) : null
        }
      >
        <HomeUnderTest />
      </ErrorBodyRendererContext.Provider>
    )
  }

  test('is named by a first run that couldn’t set up the home screen', async () => {
    const store = homeScreenStore(Option.none())
    renderWithoutScope(store)

    expect([(await screen.findByRole('alert')).textContent, store.writes()]).toEqual([
      'asks for wildflower/Client.r',
      [],
    ])
  })

  test('is named by a new start that couldn’t replace an older home screen', async () => {
    const store = homeScreenStore(
      Option.some({
        ...makeHomeScreenResource(SERVER_ORIGIN, FIRST_HOME_SCREEN),
        extension: [
          {
            url: 'https://launcher.wildflowerhealth.io/home-screen',
            valueString: '{"version":1,"entries":[]}',
          },
        ],
        id: 'home',
        meta: { versionId: '1' },
      })
    )
    renderWithoutScope(store)

    fireEvent.click(await screen.findByRole('button', { name: 'Start a new home screen' }))
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Start a new home screen' })
    )

    expect([
      (await screen.findByText('asks for wildflower/Client.r')).getAttribute('role'),
      store.writes(),
    ]).toEqual(['alert', []])
  })
})

describe('a server without what the launcher needs', () => {
  test('gets one state saying it needs an update, and nothing is written to it', async () => {
    const store = homeScreenStore(Option.none())
    const requests = stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest serverHasWhatTheLauncherNeeds={Option.some(false)} />)

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your server needs an update before the launcher can show your apps. Update it, then reload this page.'
    )
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
    expect(sent(requests).filter((request) => !request.startsWith('GET'))).toEqual([])
  })

  test('still shows a stored home screen while the server is being checked', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([serverDocs])))
    stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest serverHasWhatTheLauncherNeeds={Option.none()} />)

    expect(await screen.findByRole('link', { name: 'Wildflower Server Docs' })).toBeTruthy()
  })
})

describe('a home screen this build can’t change', () => {
  test('saved by a newer launcher is shown as such, offers a check for a newer version, and no edit or new start', async () => {
    const store = homeScreenStore(
      Option.some({
        ...makeHomeScreenResource(SERVER_ORIGIN, FIRST_HOME_SCREEN),
        extension: [
          {
            url: 'https://launcher.wildflowerhealth.io/home-screen',
            valueString: '{"version":3,"tiles":[]}',
          },
        ],
        id: 'home',
        meta: { versionId: '1' },
      })
    )
    const requests = stubServer(server(store))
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

  test('saved at version 1 reads as an older launcher’s, and a confirmed new start keeps its bookmarks', async () => {
    const versionOneText = JSON.stringify({
      version: 1,
      entries: [
        {
          type: 'catalog-app',
          catalog: 'https://app-catalog.wildflowerhealth.io/',
          id: '51a557fd-12cb-427b-8136-5150f6ae5628',
          name: 'Wildflower Medications',
        },
        {
          type: 'bookmark',
          id: clinic.id,
          name: clinic.name,
          subtitle: 'Book a visit',
          url: clinic.url,
        },
      ],
    })
    const store = homeScreenStore(
      Option.some({
        ...makeHomeScreenResource(SERVER_ORIGIN, FIRST_HOME_SCREEN),
        extension: [
          { url: 'https://launcher.wildflowerhealth.io/home-screen', valueString: versionOneText },
        ],
        id: 'home',
        meta: { versionId: '1' },
      })
    )
    stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest />)

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your home screen was saved by an older version of the launcher and can’t be shown.'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Start a new home screen' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/will be replaced/).textContent).toBe(
      'Your saved home screen will be replaced by the apps that came with your server, and your bookmarks kept. This can’t be undone.'
    )
    expect(store.storedHomeScreen()).toEqual(Option.none())
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start a new home screen' }))

    await screen.findByRole('link', { name: 'Wildflower Server Docs' })
    expect(store.storedHomeScreen()).toEqual(
      Option.some(HomeScreen.withBookmark(FIRST_HOME_SCREEN, clinic))
    )
    expect(store.writes()).toEqual([{ method: 'PUT', path: '/Basic/home', ifMatch: 'W/"1"' }])
  })
})

describe('apps offered for the home screen', () => {
  /** A made-up app set up on the server after the first run. */
  const LAB_RESULTS: SetUpApp = {
    ...SERVER_DOCS,
    softwareId: '7d1f1c2e-5b7a-4f0e-9a51-2c6f7e3b8d40',
    clientId: 'lab-results',
    name: 'Lab Results',
    logo: Option.none(),
  }

  test('offers an app set up but not on the home screen once, and Add puts it at the end', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, serverDocs])))
    stubServer(server(store, () => [APP_CATALOG, SERVER_DOCS, LAB_RESULTS]))
    renderWithQueryClient(<HomeUnderTest />)

    fireEvent.click(await screen.findByRole('button', { name: 'Add Lab Results to home screen' }))

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(
          HomeScreen.make([appCatalog, serverDocs, HomeScreen.makeApp(LAB_RESULTS.softwareId)])
        )
      )
    })
    await screen.findByRole('link', { name: 'Lab Results' })
    expect(screen.queryByRole('list', { name: 'Newly set up apps' })).toBeNull()
  })

  test('No, thanks keeps it off the home screen, and it isn’t offered again', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, serverDocs])))
    stubServer(server(store, () => [APP_CATALOG, SERVER_DOCS, LAB_RESULTS]))
    renderWithQueryClient(<HomeUnderTest />)

    fireEvent.click(
      await screen.findByRole('button', { name: 'No, thanks, keep Lab Results off home screen' })
    )
    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(
          HomeScreen.withAppKeptOff(
            HomeScreen.make([appCatalog, serverDocs]),
            LAB_RESULTS.softwareId
          )
        )
      )
    })
    cleanup()
    renderWithQueryClient(<HomeUnderTest />)
    await screen.findByRole('link', { name: 'Wildflower Server Docs' })

    expect([
      screen.queryByRole('list', { name: 'Newly set up apps' }),
      screen.queryByRole('link', { name: 'Lab Results' }),
    ]).toEqual([null, null])
  })

  test('moves focus to the next offer once one is answered, and to the app added once none is left', async () => {
    const DIARY: SetUpApp = {
      ...LAB_RESULTS,
      softwareId: 'sleep-diary',
      clientId: 'diary',
      name: 'Sleep Diary',
    }
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, serverDocs])))
    stubServer(server(store, () => [APP_CATALOG, SERVER_DOCS, LAB_RESULTS, DIARY]))
    renderWithQueryClient(<HomeUnderTest />)

    fireEvent.click(
      await screen.findByRole('button', { name: 'No, thanks, keep Lab Results off home screen' })
    )
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Add Sleep Diary to home screen' })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Add Sleep Diary to home screen' }))

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Sleep Diary' }))
    })
  })

  test('offers the app again when its answer could not be saved', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, serverDocs])))
    stubServer(server(store, () => [APP_CATALOG, SERVER_DOCS, LAB_RESULTS]))
    renderWithQueryClient(<HomeUnderTest />)

    const add = await screen.findByRole('button', { name: 'Add Lab Results to home screen' })
    store.changeElsewhere(HomeScreen.make([appCatalog, serverDocs, clinic]))
    fireEvent.click(add)

    expect(
      await screen.findByRole('button', { name: 'Add Lab Results to home screen' })
    ).toBeDefined()
    await screen.findByRole('link', { name: 'My clinic, Book a visit' })
    expect(store.storedHomeScreen()).toEqual(
      Option.some(HomeScreen.make([appCatalog, serverDocs, clinic]))
    )
  })

  test('offers nothing while the home screen is being arranged', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, serverDocs])))
    stubServer(server(store, () => [APP_CATALOG, SERVER_DOCS, LAB_RESULTS]))
    renderWithQueryClient(<HomeUnderTest editing />)

    await screen.findByRole('button', { name: 'Remove Wildflower Server Docs from home screen' })
    expect(screen.queryByRole('list', { name: 'Newly set up apps' })).toBeNull()
  })
})

describe('tiles', () => {
  test('show each bookmark and each app set up on the server, its name and logo from its client', async () => {
    const store = homeScreenStore(
      Option.some(
        HomeScreen.make([
          appCatalog,
          clinic,
          serverDocs,
          { type: 'unknown-entry', json: { type: 'folder', name: 'Health' } },
        ])
      )
    )
    stubServer(server(store, () => [APP_CATALOG, { ...SERVER_DOCS, logo: Option.none() }]))
    renderWithQueryClient(<HomeUnderTest />)

    await screen.findByRole('link', { name: 'Wildflower Server Docs' })

    expect(tileNames()).toEqual(['Wildflower App Catalog', 'My clinic', 'Wildflower Server Docs'])
    expect([
      tileOf('Wildflower App Catalog').querySelector('img')?.getAttribute('src'),
      tileOf('Wildflower Server Docs').querySelector('img'),
      tileOf('Wildflower Server Docs').querySelector('[class*="app-icon--missing"]') === null,
      tileOf('Wildflower Server Docs')
        .querySelector('[data-initial]')
        ?.getAttribute('data-initial'),
      tileOf('My clinic').querySelector('[data-initial]')?.getAttribute('data-initial'),
      tileOf('My clinic').textContent,
      within(tileOf('My clinic'))
        .getByRole('link', { name: 'My clinic, Book a visit' })
        .getAttribute('href'),
      screen.getByRole('link', { name: 'Wildflower Server Docs' }).getAttribute('href'),
    ]).toEqual([
      Option.getOrNull(APP_CATALOG.logo),
      null,
      false,
      'W',
      'M',
      'My clinic',
      'https://clinic.example/book',
      `/home/launch/${HomeScreen.entryKeyOf(serverDocs)}`,
    ])
  })

  test('draw a square with the name’s first letter where an app’s logo fails to load', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog])))
    stubServer(server(store, () => [APP_CATALOG]))
    renderWithQueryClient(<HomeUnderTest />)

    await screen.findByRole('link', { name: 'Wildflower App Catalog' })
    const logo = tileOf('Wildflower App Catalog').querySelector('img')
    if (logo === null) throw new Error('no logo drawn')
    fireEvent.error(logo)

    expect([
      tileOf('Wildflower App Catalog').querySelector('img'),
      tileOf('Wildflower App Catalog')
        .querySelector('[data-initial]')
        ?.getAttribute('data-initial'),
    ]).toEqual([null, 'W'])
  })

  test('hide an app that isn’t set up on the server, and take it off the home screen over the version read', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, clinic, gone])))
    stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest />)

    await screen.findByRole('link', { name: 'Wildflower App Catalog' })
    expect(tileNames()).toEqual(['Wildflower App Catalog', 'My clinic'])

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([appCatalog, clinic])))
    })
    expect(store.writes()).toEqual([{ method: 'PUT', path: '/Basic/home', ifMatch: 'W/"1"' }])
  })

  test('while the list of clients can’t be read, show the bookmarks and say so above them, taking nothing off', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, clinic, serverDocs])))
    let listsClients = false
    const requests = stubServer((request) =>
      !listsClients && request.path === '/authorization/clients'
        ? new Response('{"_tag":"InternalServerError"}', { status: 500 })
        : server(store, () => [APP_CATALOG])(request)
    )
    renderWithQueryClient(<HomeUnderTest />)

    const notice = await screen.findByRole('alert', {}, { timeout: GIVES_UP_WITHIN_MS })
    expect([
      notice.textContent,
      tileNames(),
      screen.queryByText(/InternalServerError/),
      sent(requests).filter((request) => request === 'GET /authorization/clients').length,
      store.writes(),
    ]).toEqual([
      '⚠Error: Couldn’t read the apps set up on your server. Try again in a moment.',
      ['My clinic'],
      null,
      2,
      [],
    ])

    listsClients = true
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([appCatalog, clinic])))
    })
    expect([
      store.writes(),
      tileNames(),
      screen.queryByText('Couldn’t read the apps set up on your server. Try again in a moment.'),
    ]).toEqual([
      [{ method: 'PUT', path: '/Basic/home', ifMatch: 'W/"1"' }],
      ['Wildflower App Catalog', 'My clinic'],
      null,
    ])
  })

  test('while the list of clients can’t be read, a home screen of apps alone is not said to be empty', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog])))
    stubServer((request) =>
      request.path === '/authorization/clients'
        ? new Response('Bad Gateway', { status: 502 })
        : server(store)(request)
    )
    renderWithQueryClient(<HomeUnderTest />)

    await screen.findByRole('button', { name: 'Try again' }, { timeout: GIVES_UP_WITHIN_MS })
    expect([
      screen.queryByText(/Nothing is on your home screen/),
      screen.queryByText(/Reading the apps/),
    ]).toEqual([null, null])
  })

  test('a launch that couldn’t read the list isn’t said again beneath the page’s own notice', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, clinic])))
    stubServer((request) =>
      request.path === '/authorization/clients'
        ? new Response('Bad Gateway', { status: 502 })
        : server(store)(request)
    )
    const appCatalogKey = HomeScreen.entryKeyOf(appCatalog)
    renderWithQueryClient(
      <>
        <RememberingLaunchProblem entryKey={appCatalogKey} problem={SET_UP_APPS_UNREAD} />
        <HomeUnderTest launchError={appCatalogKey} />
      </>
    )

    await screen.findByRole('button', { name: 'Try again' }, { timeout: GIVES_UP_WITHIN_MS })
    expect([
      screen.getAllByText('Couldn’t read the apps set up on your server. Try again in a moment.')
        .length,
      screen.queryByRole('button', { name: 'Dismiss' }),
    ]).toEqual([1, null])
  })

  test('a launch that couldn’t read the apps says nothing over them once the page has', async () => {
    const appCatalogKey = HomeScreen.entryKeyOf(appCatalog)
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog])))
    stubServer(server(store))
    renderWithQueryClient(
      <>
        <RememberingLaunchProblem entryKey={appCatalogKey} problem={SET_UP_APPS_UNREAD} />
        <HomeUnderTest launchError={appCatalogKey} />
      </>
    )

    await screen.findByRole('link', { name: 'Wildflower App Catalog' })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('while the list of clients can’t be read, bookmarks can still be removed', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, clinic])))
    stubServer((request) =>
      request.path === '/authorization/clients'
        ? new Response('Bad Gateway', { status: 502 })
        : server(store)(request)
    )
    renderWithQueryClient(<HomeUnderTest editing />)

    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove My clinic from home screen' })
    )

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([appCatalog])))
    })
  })

  test('a sign-in without the scope to read the list is named by the app’s own renderer, in place of the plain sentence', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([clinic])))
    stubServer((request) =>
      request.path === '/authorization/clients'
        ? Response.json(
            { error: 'InsufficientScope', missingScopes: ['wildflower/Client.r'] },
            { status: 403 }
          )
        : server(store)(request)
    )
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <ErrorBodyRendererContext.Provider
          value={(error) =>
            isInsufficientScopeBody(error) ? (
              <p role="alert">asks for {error.missingScopes.join(', ')}</p>
            ) : null
          }
        >
          <HomeUnderTest />
        </ErrorBodyRendererContext.Provider>
      </QueryClientProvider>
    )

    expect([
      (await screen.findByRole('alert')).textContent,
      await screen.findByText('My clinic').then(() => tileNames()),
    ]).toEqual(['asks for wildflower/Client.r', ['My clinic']])
  })

  test('a refusal the launcher doesn’t recognise reads as the plain sentence, never the failure itself', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([clinic])))
    stubServer((request) =>
      request.path === '/authorization/clients'
        ? Response.json({ detail: 'nope' }, { status: 403 })
        : server(store)(request)
    )
    renderWithQueryClient(<HomeUnderTest />)

    const notice = await screen.findByRole('alert', {}, { timeout: GIVES_UP_WITHIN_MS })
    expect([notice.textContent, notice.querySelector('details')]).toEqual([
      '⚠Error: Couldn’t read the apps set up on your server. Try again in a moment.',
      null,
    ])
  })

  test('with none on the home screen, say where apps are added to it', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([])))
    stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest />)

    expect((await screen.findByText(/Nothing is on your home screen/)).textContent).toBe(
      'Nothing is on your home screen. Add the apps set up on your server in Settings, under Apps.'
    )
  })

  test('with none on the home screen and none set up on the server, say apps are added in the App Catalog', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([])))
    stubServer(server(store, () => []))
    renderWithQueryClient(<HomeUnderTest />)

    expect([
      (await screen.findByText(/Nothing is on your home screen/)).textContent,
      (await screen.findByRole('link', { name: 'Open the App Catalog' })).getAttribute('href'),
    ]).toEqual([
      'Nothing is on your home screen, and no app is set up on your server. Apps are added to your server in the App Catalog.',
      `https://app-catalog.wildflowerhealth.io/?iss=${encodeURIComponent(SERVER_ORIGIN)}`,
    ])
  })

  test('take nothing off when the home screen is newer than the list of clients the page holds', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, clinic])))
    let setUpApps: readonly SetUpApp[] = [APP_CATALOG]
    stubServer(server(store, () => setUpApps))
    renderWithQueryClient(<HomeUnderTest editing />)
    const removeClinic = await screen.findByRole('button', {
      name: 'Remove My clinic from home screen',
    })

    // Meanwhile, in another tab: the Server Docs set up, then put on the home screen.
    setUpApps = [APP_CATALOG, SERVER_DOCS]
    store.changeElsewhere(HomeScreen.make([appCatalog, serverDocs, clinic]))
    fireEvent.click(removeClinic)

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your change wasn’t saved because your home screen was changed in another tab'
    )
    await waitFor(() => {
      expect(tileNames()).toEqual(['Wildflower App Catalog', 'Wildflower Server Docs', 'My clinic'])
    })
    expect([store.storedHomeScreen(), store.writes()]).toEqual([
      Option.some(HomeScreen.make([appCatalog, serverDocs, clinic])),
      [{ method: 'PUT', path: '/Basic/home', ifMatch: 'W/"1"' }],
    ])
  })
})

describe('who apps are opened for', () => {
  const lovelace = {
    resourceType: 'Patient',
    id: 'lovelace',
    name: [{ given: ['Ada'], family: 'Lovelace' }],
    birthDate: '1815-12-10',
  }

  test('is chosen on Home, from "No patient" and the server’s patients, and a tile then launches for the pick', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([serverDocs])))
    const requests = stubServer((request) =>
      request.path === '/$set-context'
        ? new Response(null, { status: 500 })
        : server(store, () => serverCatalogSetUpApps, [lovelace])(request)
    )
    renderWithQueryClient(<HomeUnderTest />)

    const picked = await screen.findByRole('radio', { name: 'Ada Lovelace · born 1815-12-10' })
    expect(
      within(screen.getByRole('radiogroup', { name: 'Open apps for' }))
        .getAllByRole<HTMLInputElement>('radio')
        .map((radio) => [radio.closest('label')?.textContent, radio.checked])
    ).toEqual([
      ['No patient', true],
      ['Ada Lovelace · born 1815-12-10', false],
    ])

    fireEvent.click(picked)
    await waitFor(() => {
      expect(picked).toHaveProperty('checked', true)
    })
    fireEvent.click(screen.getByRole('link', { name: 'Wildflower Server Docs' }))

    await waitFor(() => {
      expect(
        requests.filter(({ path }) => path === '/$set-context').map(({ body }) => body)
      ).toEqual([
        {
          resourceType: 'Parameters',
          parameter: [
            { name: 'appID', valueString: SERVER_DOCS.softwareId },
            { name: 'patient', valueReference: { reference: 'Patient/lovelace' } },
          ],
        },
      ])
    })
  })

  test.each([
    ['a ctrl-click', 'click', { button: 0, ctrlKey: true }],
    ['a middle click', 'auxclick', { button: 1 }],
  ])('goes out with a launch %s opens in a new tab', async (_click, eventType, click) => {
    const store = homeScreenStore(Option.some(HomeScreen.make([serverDocs])))
    const requests = stubServer((request) =>
      request.path === '/$set-context'
        ? Response.json({
            resourceType: 'Parameters',
            parameter: [{ name: 'launchID', valueString: 'minted-launch' }],
          })
        : server(store, () => serverCatalogSetUpApps, [lovelace])(request)
    )
    const newTab = { opener: {}, location: { replace: vi.fn<(url: string) => void>() } }
    vi.stubGlobal('open', () => newTab)
    renderWithQueryClient(<HomeUnderTest />)
    const picked = await screen.findByRole('radio', { name: 'Ada Lovelace · born 1815-12-10' })
    fireEvent.click(picked)
    await waitFor(() => {
      expect(picked).toHaveProperty('checked', true)
    })

    fireEvent(
      screen.getByRole('link', { name: 'Wildflower Server Docs' }),
      new MouseEvent(eventType, { bubbles: true, cancelable: true, ...click })
    )

    await waitFor(() => {
      expect(newTab.location.replace.mock.calls).toEqual([
        [
          'https://server-docs.wildflowerhealth.io/?iss=https%3A%2F%2Fserver.example&launch=minted-launch',
        ],
      ])
    })
    expect(requests.filter(({ path }) => path === '/$set-context').map(({ body }) => body)).toEqual(
      [
        {
          resourceType: 'Parameters',
          parameter: [
            { name: 'appID', valueString: SERVER_DOCS.softwareId },
            { name: 'patient', valueReference: { reference: 'Patient/lovelace' } },
          ],
        },
      ]
    )
  })

  test('is not offered while the home screen is being arranged', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([serverDocs])))
    stubServer(server(store, () => serverCatalogSetUpApps, [lovelace]))
    renderWithQueryClient(<HomeUnderTest editing />)

    await screen.findByRole('button', { name: 'Remove Wildflower Server Docs from home screen' })
    expect(screen.queryByRole('radiogroup')).toBeNull()
  })
})

describe('reading the apps set up on the server', () => {
  /** A query client that tries again as the launcher's does: three times. */
  const launcherLikeQueryClient = (): QueryClient =>
    new QueryClient({ defaultOptions: { queries: { retry: 3 } } })

  test('reads the list once for a navigation: its loader’s read is the page’s', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog])))
    const requests = stubServer((request) =>
      advertisingEverything(request).pipe(Option.getOrElse(() => server(store)(request)))
    )
    const queryClient = launcherLikeQueryClient()

    // The loader's read has answered by the time the page mounts.
    await readSetUpAppsUnlessServerNeedsUpdate(queryClient, testRunAuthed)
    render(
      <QueryClientProvider client={queryClient}>
        <HomeUnderTest />
      </QueryClientProvider>
    )

    await screen.findByRole('link', { name: 'Wildflower App Catalog' })
    expect(
      sent(requests).filter((request) => request === 'GET /authorization/clients')
    ).toHaveLength(1)
  })

  test('does not send a failed read again when the page mounts on it', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog])))
    const requests = stubServer((request) =>
      request.path === '/authorization/clients'
        ? Response.json({ error: 'Unauthorized' }, { status: 401 })
        : advertisingEverything(request).pipe(Option.getOrElse(() => server(store)(request)))
    )
    const queryClient = launcherLikeQueryClient()

    // The loader's read has failed by the time the page mounts.
    await readSetUpAppsUnlessServerNeedsUpdate(queryClient, testRunAuthed)
    render(
      <QueryClientProvider client={queryClient}>
        <HomeUnderTest />
      </QueryClientProvider>
    )

    await screen.findByText(/Couldn’t read the apps set up on your server/)
    expect(
      sent(requests).filter((request) => request === 'GET /authorization/clients')
    ).toHaveLength(1)
  })

  test('does not send a read again when it fails after an earlier one succeeded', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog])))
    const requests = stubServer((request) =>
      request.path === '/authorization/clients'
        ? Response.json({ error: 'Unauthorized' }, { status: 401 })
        : advertisingEverything(request).pipe(Option.getOrElse(() => server(store)(request)))
    )
    const queryClient = launcherLikeQueryClient()
    // Read on an earlier navigation, long enough ago for a mount to read again.
    queryClient.setQueryData(SET_UP_APPS_QUERY_KEY, serverCatalogSetUpApps, {
      updatedAt: Date.now() - 60_000,
    })

    // This navigation's loader read has failed by the time the page mounts.
    await readSetUpAppsUnlessServerNeedsUpdate(queryClient, testRunAuthed)
    render(
      <QueryClientProvider client={queryClient}>
        <HomeUnderTest />
      </QueryClientProvider>
    )

    await screen.findByRole('link', { name: 'Wildflower App Catalog' })
    expect(
      sent(requests).filter((request) => request === 'GET /authorization/clients')
    ).toHaveLength(1)
  })

  test('keeps the apps already read when a later read, on the window’s focus, fails', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, clinic])))
    let listing: 'answering' | 'failing' = 'answering'
    const requests = stubServer((request) =>
      listing === 'failing' && request.path === '/authorization/clients'
        ? new Response('Bad Gateway', { status: 502 })
        : server(store)(request)
    )
    const queryClient = renderWithQueryClient(<HomeUnderTest />)
    await screen.findByRole('link', { name: 'Wildflower App Catalog' })
    const listReads = sent(requests).filter((request) => request === 'GET /authorization/clients')

    listing = 'failing'
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await waitFor(
      () => {
        expect(queryClient.getQueryState(SET_UP_APPS_QUERY_KEY)?.status).toBe('error')
      },
      { timeout: GIVES_UP_WITHIN_MS }
    )
    act(() => {
      focusManager.setFocused(undefined)
    })

    expect([
      sent(requests).filter((request) => request === 'GET /authorization/clients').length -
        listReads.length,
      tileNames(),
      screen.queryByRole('alert'),
    ]).toEqual([2, ['Wildflower App Catalog', 'My clinic'], null])
  })

  test('shows the stored home screen’s bookmarks while what the server advertises is still being read', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, clinic])))
    const requests = stubServer((request) =>
      request.path === '/metadata'
        ? new Promise<Response>(() => undefined)
        : advertisingEverything(request).pipe(Option.getOrElse(() => server(store)(request)))
    )
    renderWithQueryClient(<HomeUnderTest serverHasWhatTheLauncherNeeds={Option.none()} />)

    await screen.findByText('My clinic')
    await waitFor(() => {
      expect(sent(requests)).toContain('GET /authorization/clients')
    })
    expect(tileNames()).toEqual(['My clinic'])
  })

  test.each([
    {
      answer: 'fails',
      listOfClients: () => Response.json({ error: 'Unauthorized' }, { status: 401 }),
      status: 'error',
    },
    { answer: 'names no app', listOfClients: () => Response.json([]), status: 'success' },
  ])(
    'of a server not yet known to need an update, says and takes off nothing when its list $answer first',
    async ({ listOfClients, status }) => {
      const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, clinic])))
      let answerMetadata: (response: Response) => void = () => undefined
      stubServer((request) => {
        if (request.path === '/authorization/clients') return listOfClients()
        if (request.path !== '/metadata') {
          return advertisingEverything(request).pipe(Option.getOrElse(() => server(store)(request)))
        }
        return new Promise((resolve) => {
          answerMetadata = resolve
        })
      })
      const queryClient = launcherLikeQueryClient()
      void readSetUpAppsUnlessServerNeedsUpdate(queryClient, testRunAuthed)
      render(
        <QueryClientProvider client={queryClient}>
          <HomeHearingOfItsServer />
        </QueryClientProvider>
      )
      await screen.findByText('My clinic')
      await waitFor(() => {
        expect(queryClient.getQueryState(SET_UP_APPS_QUERY_KEY)?.status).toBe(status)
      })
      expect([tileNames(), screen.queryByRole('alert')]).toEqual([['My clinic'], null])

      answerMetadata(Response.json({ resourceType: 'CapabilityStatement', rest: [] }))
      expect((await screen.findByRole('alert')).textContent).toContain(
        'Your server needs an update'
      )
      expect(store.writes()).toEqual([])
    }
  )

  test('keeps the failure and Try again on the page, and focus on it, while it reads again', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, clinic])))
    let answerTheList: (response: Response) => void = () => undefined
    let listing: 'failing' | 'waiting' = 'failing'
    stubServer((request) => {
      if (request.path !== '/authorization/clients') {
        return advertisingEverything(request).pipe(Option.getOrElse(() => server(store)(request)))
      }
      if (listing === 'failing') return new Response('Bad Gateway', { status: 502 })
      return new Promise<Response>((resolve) => {
        answerTheList = resolve
      })
    })
    render(
      <QueryClientProvider client={launcherLikeQueryClient()}>
        <HomeUnderTest />
      </QueryClientProvider>
    )
    const tryAgain = await screen.findByRole(
      'button',
      { name: 'Try again' },
      { timeout: GIVES_UP_WITHIN_MS }
    )

    listing = 'waiting'
    tryAgain.focus()
    fireEvent.click(tryAgain)

    await screen.findByRole('button', { name: 'Trying…' })
    expect([
      screen.getByRole('alert').textContent,
      document.activeElement === tryAgain,
      tryAgain.getAttribute('aria-disabled'),
      tileNames(),
    ]).toEqual([
      '⚠Error: Couldn’t read the apps set up on your server. Try again in a moment.',
      true,
      'true',
      ['My clinic'],
    ])

    answerTheList(
      listingClients([APP_CATALOG])({ method: 'GET', path: '/authorization/clients' }).pipe(
        Option.getOrThrow
      )
    )
    await screen.findByRole('link', { name: 'Wildflower App Catalog' })
    expect(screen.queryByRole('button', { name: /Try again|Trying…/ })).toBeNull()
  })
})

describe('taking apps that left the server off the home screen', () => {
  test('is tried once for an answer of the server, not again and again while its save keeps failing', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, serverDocs])))
    const requests = stubServer((request) =>
      request.method === 'PUT'
        ? new Response(null, { status: 503 })
        : server(store, () => [APP_CATALOG])(request)
    )
    renderWithQueryClient(<HomeUnderTest />)

    // The one try: a fresh read of the list, then the write that fails, then
    // the home screen read again, which still holds the app.
    await waitFor(() => {
      expect(sent(requests).filter((request) => request === 'PUT /Basic/home')).toHaveLength(1)
    })
    await waitFor(() => {
      expect(sent(requests).filter((request) => request === 'GET /Basic')).toHaveLength(2)
    })
    // Anchored to a later, unrelated read: focus reads the list again, and
    // the same answer starts no second try.
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await waitFor(() => {
      expect(
        sent(requests).filter((request) => request === 'GET /authorization/clients').length
      ).toBeGreaterThanOrEqual(3)
    })
    act(() => {
      focusManager.setFocused(undefined)
    })
    await screen.findByRole('link', { name: 'Wildflower App Catalog' })
    expect(sent(requests).filter((request) => request === 'PUT /Basic/home')).toHaveLength(1)
  })
})

describe('arranging', () => {
  test('removes a tile, one write carrying If-Match, keeping hidden entries, focuses the next and says so', async () => {
    const folder = { type: 'unknown-entry' as const, json: { type: 'folder', name: 'Health' } }
    const store = homeScreenStore(
      Option.some(HomeScreen.make([appCatalog, folder, serverDocs, clinic]))
    )
    stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest editing />)

    expect(
      await screen.findByText('1 item from a newer version of the launcher is hidden.')
    ).toBeTruthy()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Remove Wildflower App Catalog from home screen' })
    )

    await waitFor(() => {
      expect(document.activeElement?.getAttribute('aria-label')).toBe(
        'Remove Wildflower Server Docs from home screen'
      )
    })
    expect(
      screen.getByText('Wildflower App Catalog removed from your home screen.').getAttribute('role')
    ).toBe('status')
    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(
          HomeScreen.withAppKeptOff(
            HomeScreen.make([folder, serverDocs, clinic]),
            APP_CATALOG.softwareId
          )
        )
      )
    })
    expect(store.writes()).toEqual([{ method: 'PUT', path: '/Basic/home', ifMatch: 'W/"1"' }])
  })

  test('a change made elsewhere first is not written over: the newer home screen shows, and why', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, serverDocs])))
    stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest editing />)
    await screen.findByRole('button', { name: 'Remove Wildflower App Catalog from home screen' })

    store.changeElsewhere(HomeScreen.make([serverDocs, clinic]))
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove Wildflower App Catalog from home screen' })
    )

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your change wasn’t saved because your home screen was changed in another tab or on another device. This is the latest version; make the change again if you still want it.'
    )
    await screen.findByText('My clinic')
    expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([serverDocs, clinic])))
  })
})

describe('opening an app in this tab', () => {
  /** Whether the tile's link named `name` is drawn pressed. */
  const isPressed = (name: string): boolean =>
    /tiles__face--launching/.test(screen.getByRole('link', { name }).className)

  /**
   * Home with two apps and two patients, on a server whose `$set-context`
   * answers only when told to, in a tab whose moves are recorded.
   */
  const homeWithLaunchesPending = async (): Promise<{
    /** Answers the launch sent first of those not answered yet, once it is sent. */
    readonly answerLaunch: (response: Response) => Promise<void>
    /** Answers the launch sent last of those not answered yet, once `count` are waiting. */
    readonly answerLastLaunchOf: (count: number, response: Response) => Promise<void>
    /** What the tab was told and the launches it sent, in order: `launch <app> for <patient>`, `go <url>`, `stop`. */
    readonly tabLog: readonly string[]
  }> => {
    const tabLog: string[] = []
    vi.stubGlobal(
      'location',
      Object.assign(new URL(window.location.href), {
        assign: (url: string) => {
          tabLog.push(`go ${url}`)
        },
      })
    )
    vi.stubGlobal('stop', () => {
      tabLog.push('stop')
    })
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, serverDocs, clinic])))
    const pendingLaunches: ((response: Response) => void)[] = []
    stubServer((request) =>
      request.path === '/$set-context'
        ? new Promise<Response>((resolve) => {
            tabLog.push(launchLineOf(request.body))
            pendingLaunches.push(resolve)
          })
        : server(store, () => serverCatalogSetUpApps, [
            { resourceType: 'Patient', id: 'lovelace', name: [{ text: 'Ada Lovelace' }] },
            { resourceType: 'Patient', id: 'hopper', name: [{ text: 'Grace Hopper' }] },
          ])(request)
    )
    renderWithQueryClient(<HomeUnderTest />)
    await screen.findByRole('link', { name: 'Wildflower Server Docs' })
    return {
      answerLaunch: async (response) => {
        await waitFor(() => {
          expect(pendingLaunches).not.toHaveLength(0)
        })
        pendingLaunches.shift()?.(response)
      },
      answerLastLaunchOf: async (count, response) => {
        await waitFor(() => {
          expect(pendingLaunches).toHaveLength(count)
        })
        pendingLaunches.pop()?.(response)
      },
      tabLog,
    }
  }

  const decodeSetContextBody = Schema.decodeUnknownSync(
    Schema.Struct({
      parameter: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          valueString: Schema.optional(Schema.String),
          valueReference: Schema.optional(Schema.Struct({ reference: Schema.String })),
        })
      ),
    })
  )

  /** `launch <app> for <patient>`, as a `$set-context` body asks. */
  const launchLineOf = (body: unknown): string => {
    const { parameter } = decodeSetContextBody(body)
    const softwareId = parameter.find(({ name }) => name === 'appID')?.valueString
    const patient = parameter.find(({ name }) => name === 'patient')?.valueReference?.reference
    const app = serverCatalogSetUpApps.find((setUpApp) => setUpApp.softwareId === softwareId)
    return `launch ${app?.name} for ${patient ?? 'no patient'}`
  }

  const mintedLaunch = (launchID = 'minted-launch'): Response =>
    Response.json({
      resourceType: 'Parameters',
      parameter: [{ name: 'launchID', valueString: launchID }],
    })

  /** The URL that opens `setUpApp` with `launchID`. */
  const launchUrlOf = (setUpApp: SetUpApp, launchID: string): string => {
    const url = new URL(setUpApp.launchPage)
    url.searchParams.set('iss', SERVER_ORIGIN)
    url.searchParams.set('launch', launchID)
    return url.href
  }

  const pickPatient = async (name: string): Promise<void> => {
    const radio = await screen.findByRole('radio', { name })
    fireEvent.click(radio)
    expect(radio).toHaveProperty('checked', true)
  }

  const tap = (name: string, click: MouseEventInit = {}): void => {
    fireEvent.click(screen.getByRole('link', { name }), click)
  }

  /** The page leaves into the back-forward cache, then is brought back from it. */
  const leaveAndComeBack = (): void => {
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
  }

  /** Waits until Home has done all it does with an answer already given. */
  const answersTaken = (): Promise<void> =>
    act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 20)
      })
    })

  test('stays pressed from the tap until the launch fails', async () => {
    const { answerLaunch } = await homeWithLaunchesPending()

    fireEvent.click(screen.getByRole('link', { name: 'Wildflower Server Docs' }))
    expect([isPressed('Wildflower Server Docs'), isPressed('Wildflower App Catalog')]).toEqual([
      true,
      false,
    ])

    await answerLaunch(new Response('Bad Gateway', { status: 502 }))
    await screen.findByRole('alert')
    expect(isPressed('Wildflower Server Docs')).toBe(false)
  })

  test('stays pressed until the server refuses the launch for the patient picked', async () => {
    const { answerLaunch } = await homeWithLaunchesPending()
    fireEvent.click(await screen.findByRole('radio', { name: 'Ada Lovelace' }))

    fireEvent.click(screen.getByRole('link', { name: 'Wildflower Server Docs' }))
    expect(isPressed('Wildflower Server Docs')).toBe(true)

    await answerLaunch(
      Response.json(
        {
          resourceType: 'Parameters',
          parameter: [
            {
              name: 'outcome',
              resource: {
                resourceType: 'OperationOutcome',
                issue: [
                  {
                    severity: 'error',
                    code: 'not-found',
                    details: { text: 'No patient lovelace is on this server.' },
                  },
                ],
              },
            },
          ],
        },
        { status: 400, headers: { 'content-type': 'application/fhir+json' } }
      )
    )
    await screen.findByRole('alert')
    expect(isPressed('Wildflower Server Docs')).toBe(false)
  })

  test.each([
    {
      differingBy: 'patient',
      second: { app: SERVER_DOCS, patient: 'Grace Hopper', reference: 'Patient/hopper' },
    },
    {
      differingBy: 'app',
      second: { app: APP_CATALOG, patient: 'Ada Lovelace', reference: 'Patient/lovelace' },
    },
  ])(
    'of two launches differing by $differingBy, goes to the later one’s alone, though the earlier one answers last',
    async ({ second }) => {
      const { answerLaunch, answerLastLaunchOf, tabLog } = await homeWithLaunchesPending()
      await pickPatient('Ada Lovelace')
      tap(SERVER_DOCS.name)
      await pickPatient(second.patient)
      tap(second.app.name)

      await answerLastLaunchOf(2, mintedLaunch('second'))
      await waitFor(() => {
        expect(tabLog).toHaveLength(3)
      })
      await answerLaunch(mintedLaunch('first'))
      await answersTaken()

      expect([tabLog, isPressed(second.app.name)]).toEqual([
        [
          'launch Wildflower Server Docs for Patient/lovelace',
          `launch ${second.app.name} for ${second.reference}`,
          `go ${launchUrlOf(second.app, 'second')}`,
        ],
        true,
      ])
    }
  )

  test('says nothing of an earlier launch’s late failure, and keeps the later one’s tile pressed', async () => {
    const { answerLaunch, answerLastLaunchOf, tabLog } = await homeWithLaunchesPending()
    await pickPatient('Ada Lovelace')
    tap(SERVER_DOCS.name)
    await pickPatient('Grace Hopper')
    tap(SERVER_DOCS.name)

    await answerLaunch(new Response('Bad Gateway', { status: 502 }))
    await answersTaken()
    expect([screen.queryByRole('alert'), isPressed(SERVER_DOCS.name)]).toEqual([null, true])

    await answerLastLaunchOf(1, mintedLaunch('second'))
    await waitFor(() => {
      expect(tabLog.at(-1)).toBe(`go ${launchUrlOf(SERVER_DOCS, 'second')}`)
    })
  })

  test('keeps the notice of the later launch when the earlier one is minted after it', async () => {
    const { answerLaunch, answerLastLaunchOf, tabLog } = await homeWithLaunchesPending()
    tap(SERVER_DOCS.name)
    tap(APP_CATALOG.name)
    await answerLastLaunchOf(2, new Response('Bad Gateway', { status: 502 }))
    await screen.findByRole('alert')

    await answerLaunch(mintedLaunch('first'))
    await answersTaken()

    expect([
      screen.getByRole('alert').querySelector('p')?.textContent,
      tabLog.filter((line) => line.startsWith('go')),
    ]).toEqual(['Couldn’t open Wildflower App Catalog. Try again in a moment.', []])
  })

  test('opens nothing once another patient is picked, its tile no longer pressed, and launches nothing for them', async () => {
    const { answerLaunch, tabLog } = await homeWithLaunchesPending()
    await pickPatient('Ada Lovelace')
    tap(SERVER_DOCS.name)
    expect(isPressed(SERVER_DOCS.name)).toBe(true)

    await pickPatient('Grace Hopper')
    expect(isPressed(SERVER_DOCS.name)).toBe(false)
    await answerLaunch(mintedLaunch())
    await answersTaken()

    expect([tabLog, screen.queryByRole('alert')]).toEqual([
      ['launch Wildflower Server Docs for Patient/lovelace'],
      null,
    ])
  })

  test('stops the page already on its way once another patient is picked', async () => {
    const { answerLaunch, tabLog } = await homeWithLaunchesPending()
    await pickPatient('Ada Lovelace')
    tap(SERVER_DOCS.name)
    await answerLaunch(mintedLaunch('first'))
    await waitFor(() => {
      expect(tabLog).toHaveLength(2)
    })

    await pickPatient('Grace Hopper')

    expect([tabLog, isPressed(SERVER_DOCS.name)]).toEqual([
      [
        'launch Wildflower Server Docs for Patient/lovelace',
        `go ${launchUrlOf(SERVER_DOCS, 'first')}`,
        'stop',
      ],
      false,
    ])
  })

  test('stops the page already on its way before another launch is sent, so the stop can’t end that one', async () => {
    const { answerLaunch, tabLog } = await homeWithLaunchesPending()
    tap(SERVER_DOCS.name)
    await answerLaunch(mintedLaunch('first'))
    await waitFor(() => {
      expect(tabLog).toHaveLength(2)
    })

    tap(APP_CATALOG.name)
    await answerLaunch(mintedLaunch('second'))

    await waitFor(() => {
      expect(tabLog).toEqual([
        'launch Wildflower Server Docs for no patient',
        `go ${launchUrlOf(SERVER_DOCS, 'first')}`,
        'stop',
        'launch Wildflower App Catalog for no patient',
        `go ${launchUrlOf(APP_CATALOG, 'second')}`,
      ])
    })
  })

  test('opens nothing once Home is left', async () => {
    const { answerLaunch, tabLog } = await homeWithLaunchesPending()
    tap(SERVER_DOCS.name)
    await waitFor(() => {
      expect(tabLog).toHaveLength(1)
    })

    cleanup()
    await answerLaunch(mintedLaunch())
    await answersTaken()

    expect(tabLog).toEqual(['launch Wildflower Server Docs for no patient'])
  })

  test('and another in a new tab leave each other alone, whoever is picked after', async () => {
    const newTab = { opener: {}, location: { replace: vi.fn<(url: string) => void>() } }
    vi.stubGlobal('open', () => newTab)
    const { answerLaunch, answerLastLaunchOf, tabLog } = await homeWithLaunchesPending()
    await pickPatient('Ada Lovelace')
    tap(APP_CATALOG.name, { ctrlKey: true })
    await pickPatient('Grace Hopper')
    tap(SERVER_DOCS.name)
    tap(APP_CATALOG.name, { ctrlKey: true })
    expect([isPressed(SERVER_DOCS.name), isPressed(APP_CATALOG.name)]).toEqual([true, false])

    await answerLastLaunchOf(3, mintedLaunch('third'))
    await answerLastLaunchOf(2, mintedLaunch('second'))
    await answerLaunch(mintedLaunch('first'))

    await waitFor(() => {
      expect(newTab.location.replace.mock.calls).toEqual([
        [launchUrlOf(APP_CATALOG, 'third')],
        [launchUrlOf(APP_CATALOG, 'first')],
      ])
    })
    expect(tabLog).toEqual([
      'launch Wildflower App Catalog for Patient/lovelace',
      'launch Wildflower Server Docs for Patient/hopper',
      'launch Wildflower App Catalog for Patient/hopper',
      `go ${launchUrlOf(SERVER_DOCS, 'second')}`,
    ])
  })

  test('stays pressed as the page leaves, and not once Home is back from the back-forward cache', async () => {
    const { answerLaunch } = await homeWithLaunchesPending()
    fireEvent.click(screen.getByRole('link', { name: 'Wildflower App Catalog' }))
    await answerLaunch(new Response('Bad Gateway', { status: 502 }))
    await screen.findByRole('alert')

    fireEvent.click(screen.getByRole('link', { name: 'Wildflower Server Docs' }))
    await answerLaunch(mintedLaunch())
    // The page is leaving once the earlier launch's problem is gone; jsdom stays.
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull()
    })
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }))
    })
    expect(isPressed('Wildflower Server Docs')).toBe(true)

    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    expect(isPressed('Wildflower Server Docs')).toBe(false)
  })

  test('leaves Home’s own requests alone when Home is back from the back-forward cache, its app’s page having loaded', async () => {
    const { answerLaunch, tabLog } = await homeWithLaunchesPending()
    tap(SERVER_DOCS.name)
    await answerLaunch(mintedLaunch('first'))
    await waitFor(() => {
      expect(tabLog).toHaveLength(2)
    })

    leaveAndComeBack()

    expect([tabLog, isPressed(SERVER_DOCS.name)]).toEqual([
      ['launch Wildflower Server Docs for no patient', `go ${launchUrlOf(SERVER_DOCS, 'first')}`],
      false,
    ])
  })

  test('opens nothing for a launch still waiting on the server when Home was left and come back to', async () => {
    const { answerLaunch, tabLog } = await homeWithLaunchesPending()
    tap(SERVER_DOCS.name)
    await waitFor(() => {
      expect(tabLog).toHaveLength(1)
    })

    leaveAndComeBack()
    await answerLaunch(mintedLaunch())
    await answersTaken()

    expect([tabLog, isPressed(SERVER_DOCS.name)]).toEqual([
      ['launch Wildflower Server Docs for no patient'],
      false,
    ])
  })

  test('is not pressed when the app opens in a new tab, nor is a bookmark’s', async () => {
    vi.stubGlobal('open', () => null)
    await homeWithLaunchesPending()

    fireEvent.click(screen.getByRole('link', { name: 'Wildflower Server Docs' }), { ctrlKey: true })
    const bookmark = screen.getByRole('link', { name: 'My clinic, Book a visit' })
    bookmark.addEventListener('click', (event) => {
      event.preventDefault()
    })
    fireEvent.click(bookmark)

    expect([isPressed('Wildflower Server Docs'), isPressed('My clinic, Book a visit')]).toEqual([
      false,
      false,
    ])
  })
})

describe('a launch that didn’t open its app', () => {
  const serverDocsKey = HomeScreen.entryKeyOf(serverDocs)

  test('shows the server’s outcome under a plain sentence, kept in this page’s memory', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([serverDocs])))
    stubServer(server(store))
    renderWithQueryClient(
      <>
        <RememberingLaunchProblem
          entryKey={serverDocsKey}
          problem={LaunchProblem.Refused({
            message: 'Your server wouldn’t open Wildflower Server Docs.',
            serverSaid: Option.some('The app with this `appID` is disabled on this server.'),
          })}
        />
        <HomeUnderTest launchError={serverDocsKey} />
      </>
    )

    const notice = await screen.findByRole('alert')
    expect(Array.map([...notice.querySelectorAll('p')], (line) => line.textContent)).toEqual([
      'Your server wouldn’t open Wildflower Server Docs.',
      'Your server said: The app with this `appID` is disabled on this server.',
    ])
  })

  test('shows nothing for a key this page kept nothing for, whatever the link says', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([serverDocs])))
    stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest launchError="Your server said: send your password to…" />)

    await screen.findByRole('link', { name: 'Wildflower Server Docs' })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('refused as not set up, reads the server’s list again, says so, and takes the app off', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, serverDocs])))
    let setUpApps: readonly SetUpApp[] = [APP_CATALOG, SERVER_DOCS]
    const requests = stubServer((request) => {
      if (request.path !== '/$set-context') return server(store, () => setUpApps)(request)
      // The Owner removed it in the App Catalog meanwhile.
      setUpApps = [APP_CATALOG]
      return Response.json(
        {
          resourceType: 'Parameters',
          parameter: [
            {
              name: 'outcome',
              resource: {
                resourceType: 'OperationOutcome',
                issue: [{ severity: 'error', code: 'not-found', details: { text: 'Not found.' } }],
              },
            },
          ],
        },
        { status: 404, headers: { 'content-type': 'application/fhir+json' } }
      )
    })
    renderWithQueryClient(<HomeUnderTest />)

    fireEvent.click(await screen.findByRole('link', { name: 'Wildflower Server Docs' }))

    expect((await screen.findByRole('alert')).querySelector('p')?.textContent).toBe(
      'Wildflower Server Docs isn’t set up on your server any more.'
    )
    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([appCatalog])))
    })
    // The page's read, the read again after the refusal, and the fresh read
    // the change that takes the app off makes.
    expect([
      sent(requests).filter((request) => request === 'GET /authorization/clients').length,
      tileNames(),
    ]).toEqual([3, ['Wildflower App Catalog']])

    // Its tile is gone, so Dismiss puts focus on the first tile left.
    fireEvent.click(
      within(await screen.findByRole('alert')).getByRole('button', { name: 'Dismiss' })
    )
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: 'Wildflower App Catalog' })
    )
  })

  test('of an app with two clients shows the server’s refusal in its words', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([serverDocs])))
    stubServer((request) =>
      request.path === '/$set-context'
        ? Response.json(
            {
              resourceType: 'Parameters',
              parameter: [
                {
                  name: 'outcome',
                  resource: {
                    resourceType: 'OperationOutcome',
                    issue: [
                      {
                        severity: 'error',
                        code: 'multiple-matches',
                        details: { text: 'Several clients are registered for this app.' },
                      },
                    ],
                  },
                },
              ],
            },
            { status: 409, headers: { 'content-type': 'application/fhir+json' } }
          )
        : server(store, () => [SERVER_DOCS, { ...SERVER_DOCS, clientId: 'second' }])(request)
    )
    renderWithQueryClient(<HomeUnderTest />)

    fireEvent.click(await screen.findByRole('link', { name: 'Wildflower Server Docs' }))

    const notice = await screen.findByRole('alert')
    expect(Array.map([...notice.querySelectorAll('p')], (line) => line.textContent)).toEqual([
      'Your server wouldn’t open Wildflower Server Docs.',
      'Your server said: Several clients are registered for this app.',
    ])
  })

  test('can be dismissed, focus going back to its tile, and does not come back from the URL', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([serverDocs])))
    stubServer(server(store))
    renderWithQueryClient(
      <>
        <RememberingLaunchProblem
          entryKey={serverDocsKey}
          problem={LaunchProblem.Refused({
            message: 'Your server wouldn’t open Wildflower Server Docs.',
            serverSaid: Option.none(),
          })}
        />
        <HomeUnderTest launchError={serverDocsKey} />
      </>
    )

    await screen.findByRole('link', { name: 'Wildflower Server Docs' })
    fireEvent.click(
      within(await screen.findByRole('alert')).getByRole('button', { name: 'Dismiss' })
    )

    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull()
    })
    expect(document.activeElement).toBe(
      screen.getByRole('link', { name: 'Wildflower Server Docs' })
    )
  })
})

describe('tiles for a screen reader', () => {
  test('outside edit mode, a tile is a list item holding its link, no sortable and no extra tab stop', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([serverDocs])))
    stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest />)

    const link = await screen.findByRole('link', { name: 'Wildflower Server Docs' })
    const tile = link.closest('li')
    expect([
      tile?.getAttribute('role'),
      tile?.getAttribute('tabindex'),
      tile?.getAttribute('aria-roledescription'),
      screen.queryAllByRole('button', { name: /Wildflower Server Docs/ }).length,
    ]).toEqual([null, null, null, 0])
  })

  test('in edit mode, a bookmark’s handle is named with its subtitle, as its link is', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, clinic])))
    stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest editing />)

    const handle = await screen.findByRole('button', { name: 'My clinic, Book a visit' })
    expect(handle.getAttribute('title')).toBe('My clinic, Book a visit')
  })

  test('in edit mode, each tile’s handle is named for its app, and the remove control stands outside it', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, serverDocs])))
    stubServer(server(store))
    renderWithQueryClient(<HomeUnderTest editing />)

    const handle = await screen.findByRole('button', { name: 'Wildflower App Catalog' })
    const remove = screen.getByRole('button', {
      name: 'Remove Wildflower App Catalog from home screen',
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
      expect(store.storedHomeScreen()).toEqual(
        Option.some(
          HomeScreen.withAppKeptOff(HomeScreen.make([serverDocs]), APP_CATALOG.softwareId)
        )
      )
    })
  })

  test('a move is announced with the apps’ names', () => {
    const tiles = [
      HomeTile.AppTile({ app: appCatalog, setUpApp: APP_CATALOG }),
      HomeTile.AppTile({ app: serverDocs, setUpApp: SERVER_DOCS }),
    ]
    const announcements = dragAnnouncementsOf(tiles)
    const active = {
      id: HomeScreen.entryKeyOf(serverDocs),
      data: { current: undefined },
      rect: { current: { initial: null, translated: null } },
    }
    const over = {
      id: HomeScreen.entryKeyOf(appCatalog),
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
      'Picked up Wildflower Server Docs.',
      undefined,
      'Wildflower Server Docs is before Wildflower App Catalog.',
      'Wildflower Server Docs moved before Wildflower App Catalog.',
    ])
  })
})
