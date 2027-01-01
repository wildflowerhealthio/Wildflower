import { focusManager, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  render as renderInDom,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  HomeScreen,
  HomeScreenText,
  type SetUpApp,
  type StoredHomeScreen,
} from '@wildflowerhealthio/apps-core-js'
import { Option } from 'effect'
import type { JSX, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

// The root context the `useRouteContext` mock reads; its `runAuthed` is set
// below, once the test server's imports are in.
const { routeContext } = vi.hoisted(() => ({ routeContext: { runAuthed: {} } }))

// `index.tsx` calls `createFileRoute(...)` at import and its rows render
// TanStack `<Link>`s; stub both so the body renders without a `RouterProvider`.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    createFileRoute: () => (config: unknown) => config,
    useRouteContext: ({ select }: { select: (context: unknown) => unknown }) =>
      select(routeContext),
    Link: ({
      to,
      params,
      children,
      ...rest
    }: {
      to?: string
      params?: { readonly id: string }
      children?: ReactNode
    }) => (
      <a href={params === undefined ? to : to?.replace('$id', params.id)} {...rest}>
        {children}
      </a>
    ),
  }
})

import { useHomeScreenChanges } from '../../../home-screen/home-screen-changes.ts'
import { homeScreenQueryOptions } from '../../../home-screen/home-screen-query.ts'
import {
  SetUpAppsReading,
  type SetUpAppsOnPage,
  useSetUpAppsReading,
} from '../../../set-up-apps/set-up-apps-query.ts'
import {
  APP_CATALOG,
  FIRST_HOME_SCREEN,
  homeScreenStore,
  listingClients,
  SERVER_DOCS,
  type ServerRequest,
  servingNothingElse,
  servingServerCatalog,
  storedHomeScreenResource,
  stubServer,
  testRunAuthed,
} from '../../../stub-server.test-helpers.tsx'
import { AppsListBody } from './index.tsx'

routeContext.runAuthed = testRunAuthed

/** How long the launcher keeps a read fresh unless a query says otherwise (`launcher-web`'s `query-client.ts`). */
const LAUNCHER_STALE_TIME_MS = 5 * 60 * 1000

/**
 * Settings → Apps as its route shows it, reading the home screen and the
 * apps set up on the test server through a query client with the
 * launcher's defaults, and changing the home screen through the page's
 * queue.
 */
const AppsListUnderTest = (): JSX.Element => {
  const { data: storedHomeScreen } = useQuery(homeScreenQueryOptions(testRunAuthed))
  const setUpAppsOnPage = useSetUpAppsReading()
  const {
    changeHomeScreen,
    resetHomeScreen,
    resetFailure,
    dismissResetFailure,
    isSaving,
    saveFailure,
  } = useHomeScreenChanges()
  return storedHomeScreen === undefined ? (
    <p>Reading your apps…</p>
  ) : (
    <AppsListBody
      storedHomeScreen={storedHomeScreen}
      setUpAppsOnPage={setUpAppsOnPage}
      homeScreenEdits={{
        addToHomeScreen: (softwareId) => {
          changeHomeScreen((homeScreen) => HomeScreen.withApp(homeScreen, softwareId))
        },
        resetHomeScreen,
        resetFailure,
        dismissResetFailure,
        isSaving,
        saveFailure,
      }}
      serverHasWhatTheLauncherNeeds={Option.some(true)}
    />
  )
}

/** Renders {@link AppsListUnderTest} in a query client with the launcher's defaults. */
const renderAppsList = (): QueryClient => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: LAUNCHER_STALE_TIME_MS } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <AppsListUnderTest />
    </QueryClientProvider>
  )
  return queryClient
}

const clinic: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: 'clinic-bookmark',
  name: 'My clinic',
  subtitle: Option.none(),
  url: 'https://clinic.example/book',
}

/** An app set up on the server that no first run puts on the home screen. */
const LISTER = {
  softwareId: '7d1c2b3a-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
  clientId: 'lister',
  name: 'Lister’s Lab Results',
  launchPage: 'https://lab-results.example/launch',
  logo: Option.none(),
}

/** Renders `ui` in a query client of its own, as the page's links read the App Catalog's address through one. */
const render = (ui: ReactNode): ReturnType<typeof renderInDom> =>
  renderInDom(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>)

/** The apps set up on the server, read as `setUpApps`. */
const readAs = (setUpApps: readonly SetUpApp[]): SetUpAppsOnPage => ({
  reading: SetUpAppsReading.Read({ setUpApps }),
  isReading: false,
  readAgain: () => undefined,
})

/** The home screen stored as holding `entries`. */
const storedWith = (entries: readonly HomeScreen.Entry[]): Option.Option<StoredHomeScreen> =>
  storedText(HomeScreenText.Readable({ homeScreen: HomeScreen.make(entries) }))

/** A stored home screen whose text holds `text`. */
const storedText = (text: HomeScreenText): Option.Option<StoredHomeScreen> =>
  Option.some({ id: 'home', versionId: '1', text, resource: {} })

/** What the page can do to the home screen: nothing in flight, nothing failed, each add recorded. */
const homeScreenEditsRecording = (
  added: string[] = []
): Parameters<typeof AppsListBody>[0]['homeScreenEdits'] => ({
  addToHomeScreen: (softwareId) => {
    added.push(softwareId)
  },
  resetHomeScreen: () => Promise.resolve(),
  resetFailure: Option.none(),
  dismissResetFailure: () => undefined,
  isSaving: false,
  saveFailure: Option.none(),
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('<AppsListBody>', () => {
  test('opens the App Catalog, where apps are added, when it is set up, and offers to add a bookmark', () => {
    render(
      <AppsListBody
        storedHomeScreen={storedWith([])}
        setUpAppsOnPage={readAs([APP_CATALOG, SERVER_DOCS])}
        homeScreenEdits={homeScreenEditsRecording()}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
      />
    )

    expect([
      screen.getByText(/Apps are added to your server/).textContent,
      screen.getByRole('link', { name: 'Open the App Catalog' }).getAttribute('href'),
      screen.getByRole('link', { name: 'Add bookmark' }).getAttribute('href'),
    ]).toEqual([
      'Apps are added to your server, and removed, in the App Catalog.',
      `/home/launch/${HomeScreen.appKeyOf(APP_CATALOG.softwareId)}`,
      '/settings/apps/new',
    ])
  })

  test('opens the App Catalog at its own address, for this server, when it isn’t set up', async () => {
    render(
      <AppsListBody
        storedHomeScreen={storedWith([])}
        setUpAppsOnPage={readAs([SERVER_DOCS])}
        homeScreenEdits={homeScreenEditsRecording()}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
      />
    )

    expect([
      screen.getByText(/Apps are added to your server/).textContent,
      (await screen.findByRole('link', { name: 'Open the App Catalog' })).getAttribute('href'),
    ]).toEqual([
      'Apps are added to your server in the App Catalog.',
      'https://app-catalog.wildflowerhealth.io/?iss=https%3A%2F%2Fserver.example',
    ])
  })

  test('lists the home screen’s entries in its order, its apps by their clients’ names, and none that isn’t set up', () => {
    render(
      <AppsListBody
        storedHomeScreen={storedWith([
          HomeScreen.makeApp(SERVER_DOCS.softwareId),
          clinic,
          HomeScreen.makeApp('3c9e3d4a-0b1f-4c2d-8e5f-6a7b8c9d0e1f'),
          { type: 'unknown-entry', json: { type: 'folder' } },
        ])}
        setUpAppsOnPage={readAs([SERVER_DOCS])}
        homeScreenEdits={homeScreenEditsRecording()}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
      />
    )

    const onHomeScreen = screen.getByText('On your home screen').closest('section')
    if (onHomeScreen === null) throw new Error('no list of the home screen’s entries')
    expect([
      within(onHomeScreen)
        .getAllByRole('listitem')
        .map((row) => row.textContent),
      screen.getByText('My clinic').closest('a')?.getAttribute('href'),
      screen.getByText('Wildflower Server Docs').closest('a'),
      screen.getByText('1 item from a newer version of the launcher is hidden.').textContent,
    ]).toEqual([
      ['Wildflower Server Docsserver-docs.wildflowerhealth.io', 'My clinicclinic.example'],
      '/settings/apps/clinic-bookmark',
      null,
      '1 item from a newer version of the launcher is hidden.',
    ])
  })

  test('lists the set-up apps not on the home screen, by name, each with Add to home screen', () => {
    const added: string[] = []
    render(
      <AppsListBody
        storedHomeScreen={storedWith([HomeScreen.makeApp(SERVER_DOCS.softwareId)])}
        setUpAppsOnPage={readAs([SERVER_DOCS, LISTER, APP_CATALOG])}
        homeScreenEdits={homeScreenEditsRecording(added)}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
      />
    )

    const notOnHomeScreen = screen.getByText('Not on your home screen').closest('section')
    if (notOnHomeScreen === null) throw new Error('no list of the apps not on the home screen')
    expect(
      within(notOnHomeScreen)
        .getAllByRole('listitem')
        .map((row) => row.querySelector('[class*="item-list__name"]')?.textContent)
    ).toEqual(['Lister’s Lab Results', 'Wildflower App Catalog'])
    fireEvent.click(screen.getByRole('button', { name: 'Add Lister’s Lab Results to home screen' }))
    expect(added).toEqual([LISTER.softwareId])
  })

  test('offers no Add while a change is being saved', () => {
    render(
      <AppsListBody
        storedHomeScreen={storedWith([])}
        setUpAppsOnPage={readAs([LISTER])}
        homeScreenEdits={{ ...homeScreenEditsRecording(), isSaving: true }}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
      />
    )

    expect(
      screen
        .getByRole('button', { name: 'Add Lister’s Lab Results to home screen' })
        .hasAttribute('disabled')
    ).toBe(true)
  })

  test('says what it can of a home screen it can’t list, and offers no app to add to it', () => {
    const shown = [
      Option.none(),
      storedText(HomeScreenText.FromNewerLauncher({ version: 3 })),
      storedText(HomeScreenText.Damaged({ reason: 'not JSON' })),
    ].map((storedHomeScreen) => {
      const { unmount } = render(
        <AppsListBody
          storedHomeScreen={storedHomeScreen}
          setUpAppsOnPage={readAs([LISTER])}
          homeScreenEdits={homeScreenEditsRecording()}
          serverHasWhatTheLauncherNeeds={Option.some(true)}
        />
      )
      const text = screen.getByText(/home screen/i, { selector: 'p:not(.text-body-3)' }).textContent
      const addButtons = screen.queryAllByRole('button', { name: /to home screen/ })
      unmount()
      return [text, addButtons.length]
    })
    expect(shown).toEqual([
      ['Open Home to set up your home screen.', 0],
      [
        'Your home screen was saved by a newer version of the launcher. This version can’t show or change it.',
        0,
      ],
      ['Your saved home screen is damaged and can’t be shown. Open Home to start a new one.', 0],
    ])
  })

  test('offers no way to add a bookmark to a home screen it can’t change', () => {
    const offered = [
      storedText(HomeScreenText.FromNewerLauncher({ version: 3 })),
      storedText(HomeScreenText.Damaged({ reason: 'not JSON' })),
    ].map((storedHomeScreen) => {
      const { unmount } = render(
        <AppsListBody
          storedHomeScreen={storedHomeScreen}
          setUpAppsOnPage={readAs([])}
          homeScreenEdits={homeScreenEditsRecording()}
          serverHasWhatTheLauncherNeeds={Option.some(true)}
        />
      )
      const addLink = screen.queryByRole('link', { name: 'Add bookmark' })
      unmount()
      return addLink
    })
    expect(offered).toEqual([null, null])
  })

  test('says a server without what the launcher needs needs an update, in place of its apps', () => {
    render(
      <AppsListBody
        storedHomeScreen={storedWith([clinic])}
        setUpAppsOnPage={readAs([APP_CATALOG])}
        homeScreenEdits={homeScreenEditsRecording()}
        serverHasWhatTheLauncherNeeds={Option.some(false)}
      />
    )

    expect(screen.getByRole('alert').textContent).toContain(
      'Your server needs an update before the launcher can show your apps. Update it, then reload this page.'
    )
    expect(screen.queryAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      '/settings',
    ])
  })

  test('coming back from a bookmark, puts focus on the home screen’s entries', () => {
    render(
      <AppsListBody
        storedHomeScreen={storedWith([clinic])}
        setUpAppsOnPage={readAs([])}
        homeScreenEdits={homeScreenEditsRecording()}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
        focusesEntries
      />
    )

    expect(document.activeElement?.textContent).toBe('On your home screen')
  })
})

describe('<AppsListBody> while the apps set up on the server can’t be read', () => {
  test('lists the home screen’s bookmarks under a notice with Try again, offers no app, and opens the App Catalog at its own address', async () => {
    const readAgain = vi.fn()
    render(
      <AppsListBody
        storedHomeScreen={storedWith([HomeScreen.makeApp(APP_CATALOG.softwareId), clinic])}
        setUpAppsOnPage={{
          reading: SetUpAppsReading.Unread({ failure: Option.some(new Error('Bad Gateway')) }),
          isReading: false,
          readAgain,
        }}
        homeScreenEdits={homeScreenEditsRecording()}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
      />
    )

    const onHomeScreen = screen.getByText('On your home screen').closest('section')
    if (onHomeScreen === null) throw new Error('no list of the home screen’s entries')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect([
      screen.getByRole('alert').textContent,
      within(onHomeScreen)
        .getAllByRole('listitem')
        .map((row) => row.textContent),
      screen.queryByText('Not on your home screen'),
      (await screen.findByRole('link', { name: 'Open the App Catalog' })).getAttribute('href'),
      readAgain.mock.calls.length,
    ]).toEqual([
      '⚠Error: Couldn’t read the apps set up on your server. Try again in a moment.',
      ['My clinicclinic.example'],
      null,
      'https://app-catalog.wildflowerhealth.io/?iss=https%3A%2F%2Fserver.example',
      1,
    ])
  })
})

describe('<AppsListBody> while the list is unread and the home screen holds only apps', () => {
  test('says nothing of an empty home screen, only the notice', () => {
    render(
      <AppsListBody
        storedHomeScreen={storedWith([HomeScreen.makeApp(APP_CATALOG.softwareId)])}
        setUpAppsOnPage={{
          reading: SetUpAppsReading.Unread({ failure: Option.some(new Error('Bad Gateway')) }),
          isReading: false,
          readAgain: () => undefined,
        }}
        homeScreenEdits={homeScreenEditsRecording()}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
      />
    )

    expect([
      screen.getByRole('alert').textContent,
      screen.queryByText('Nothing is on your home screen.'),
    ]).toEqual([
      '⚠Error: Couldn’t read the apps set up on your server. Try again in a moment.',
      null,
    ])
  })
})

describe('<AppsListBody> rows', () => {
  test('an app’s row shows its logo; Open the App Catalog looks like the page’s other actions', () => {
    render(
      <AppsListBody
        storedHomeScreen={storedWith([HomeScreen.makeApp(APP_CATALOG.softwareId)])}
        setUpAppsOnPage={readAs([APP_CATALOG, SERVER_DOCS])}
        homeScreenEdits={homeScreenEditsRecording()}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
      />
    )

    expect([
      [...document.querySelectorAll('li img')].map((image) => image.getAttribute('src')),
      screen.getByRole('link', { name: 'Open the App Catalog' }).className,
    ]).toEqual([
      [Option.getOrNull(APP_CATALOG.logo), Option.getOrNull(SERVER_DOCS.logo)],
      'button button-2 outline',
    ])
  })

  test('says to tap a bookmark only when one is listed', () => {
    const hints = [
      storedWith([clinic]),
      storedWith([HomeScreen.makeApp(APP_CATALOG.softwareId)]),
      storedText(HomeScreenText.FromOlderLauncher({ version: 1, bookmarks: [clinic] })),
      storedText(HomeScreenText.Damaged({ reason: 'not JSON' })),
    ].map((storedHomeScreen) => {
      const { unmount } = render(
        <AppsListBody
          storedHomeScreen={storedHomeScreen}
          setUpAppsOnPage={readAs([APP_CATALOG])}
          homeScreenEdits={homeScreenEditsRecording()}
          serverHasWhatTheLauncherNeeds={Option.some(true)}
        />
      )
      const hinted = screen.queryByText(/Tap a bookmark to edit it/) !== null
      unmount()
      return hinted
    })
    expect(hints).toEqual([true, false, false, false])
  })
})

describe('Settings → Apps against a server', () => {
  test('the first app added to an empty home screen takes focus to the list it starts', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([])))
    stubServer((request) =>
      store.answer(request).pipe(
        Option.orElse(() => listingClients([SERVER_DOCS])(request)),
        Option.getOrElse(() => servingNothingElse(request))
      )
    )
    renderAppsList()

    fireEvent.click(
      await screen.findByRole('button', { name: 'Add Wildflower Server Docs to home screen' })
    )

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(HomeScreen.make([HomeScreen.makeApp(SERVER_DOCS.softwareId)]))
      )
    })
    await screen.findByText('On your home screen')
    expect(document.activeElement?.textContent).toBe('On your home screen')
  })

  test('Add to home screen writes over the version read, and focus follows the app to its new list', async () => {
    const store = homeScreenStore(
      Option.some(HomeScreen.make([HomeScreen.makeApp(APP_CATALOG.softwareId)]))
    )
    stubServer((request) =>
      store.answer(request).pipe(
        Option.orElse(() => listingClients([APP_CATALOG, SERVER_DOCS])(request)),
        Option.getOrElse(() => servingNothingElse(request))
      )
    )
    renderAppsList()

    fireEvent.click(
      await screen.findByRole('button', { name: 'Add Wildflower Server Docs to home screen' })
    )

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(
          HomeScreen.make([
            HomeScreen.makeApp(APP_CATALOG.softwareId),
            HomeScreen.makeApp(SERVER_DOCS.softwareId),
          ])
        )
      )
    })
    expect([store.writes(), document.activeElement?.textContent]).toEqual([
      [{ method: 'PUT', path: '/Basic/home', ifMatch: 'W/"1"' }],
      'On your home screen',
    ])
  })

  test('an app set up elsewhere shows under Not on your home screen once the window regains focus', async () => {
    const store = homeScreenStore(
      Option.some(HomeScreen.make([HomeScreen.makeApp(APP_CATALOG.softwareId)]))
    )
    let setUpApps: readonly SetUpApp[] = [APP_CATALOG]
    stubServer((request) =>
      store.answer(request).pipe(
        Option.orElse(() => listingClients(setUpApps)(request)),
        Option.getOrElse(() => servingNothingElse(request))
      )
    )
    renderAppsList()
    await screen.findByText('On your home screen')
    expect(screen.queryByText('Not on your home screen')).toBeNull()

    // Meanwhile, in another tab: the Server Docs set up in the App Catalog.
    setUpApps = [APP_CATALOG, SERVER_DOCS]
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })

    const notOnHomeScreen = (await screen.findByText('Not on your home screen')).closest('section')
    expect(
      notOnHomeScreen === null ? [] : within(notOnHomeScreen).getAllByRole('listitem').length
    ).toBe(1)
    act(() => {
      focusManager.setFocused(undefined)
    })
  })
})

describe('Settings → Apps, restoring an app that came with the server', () => {
  // jsdom does not implement the native <dialog>; stub the two methods
  // `ConfirmDialog` drives for these tests.
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function showModal(): void {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function close(): void {
      this.removeAttribute('open')
      this.dispatchEvent(new Event('close'))
    }
  })

  test('lists the App Catalog once removed, and Restore sets it up again and puts it on an empty home screen, focus following it', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([])))
    let setUpApps: readonly SetUpApp[] = [SERVER_DOCS]
    const requests = stubServer((request) =>
      store.answer(request).pipe(
        Option.orElse(() => listingClients(setUpApps)(request)),
        Option.orElse(() => servingServerCatalog(request)),
        Option.orElse(() =>
          request.method === 'POST' && request.path === '/authorization/register'
            ? Option.some(
                (() => {
                  setUpApps = [SERVER_DOCS, APP_CATALOG]
                  return Response.json(
                    { client_id: APP_CATALOG.clientId, software_id: APP_CATALOG.softwareId },
                    { status: 201 }
                  )
                })()
              )
            : Option.none()
        ),
        Option.getOrElse(() => servingNothingElse(request))
      )
    )
    renderAppsList()

    await screen.findByText('Came with your server')
    fireEvent.click(screen.getByRole('button', { name: 'Restore Wildflower App Catalog' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }))

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(HomeScreen.make([HomeScreen.makeApp(APP_CATALOG.softwareId)]))
      )
    })
    const registration = requests.find(
      ({ method, path }) => method === 'POST' && path === '/authorization/register'
    )
    expect([registration?.body, screen.queryByText('Came with your server')]).toEqual([
      expect.objectContaining({ software_id: APP_CATALOG.softwareId }),
      null,
    ])
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('On your home screen')
    })
  })

  test('lists nothing to restore while every app the server came with is set up', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([])))
    const requests = stubServer((request) =>
      store.answer(request).pipe(
        Option.orElse(() => listingClients([APP_CATALOG, SERVER_DOCS])(request)),
        Option.orElse(() => servingServerCatalog(request)),
        Option.getOrElse(() => servingNothingElse(request))
      )
    )
    const queryClient = renderAppsList()

    await screen.findByText('Not on your home screen')
    await waitFor(() => {
      expect(queryClient.getQueryState(['server-catalog'])?.status).toBe('success')
    })
    expect([
      requests.some(({ path }) => path === '/apps'),
      screen.queryByText('Came with your server'),
    ]).toEqual([true, null])
  })

  test('says above the list, in the App Catalog’s words, why a restore was refused, and keeps offering it', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([])))
    stubServer((request) =>
      store.answer(request).pipe(
        Option.orElse(() => listingClients([SERVER_DOCS])(request)),
        Option.orElse(() => servingServerCatalog(request)),
        Option.orElse(() =>
          request.method === 'POST' && request.path === '/authorization/register'
            ? Option.some(
                Response.json(
                  { error: 'invalid_client_metadata', error_description: 'scope not allowed' },
                  { status: 400 }
                )
              )
            : Option.none()
        ),
        Option.getOrElse(() => servingNothingElse(request))
      )
    )
    renderAppsList()

    fireEvent.click(await screen.findByRole('button', { name: 'Restore Wildflower App Catalog' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }))

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Wildflower App Catalog: Your server wouldn’t add it: it didn’t accept this app’s catalog entry.'
    )
    expect([
      screen.getByText('Your server said: scope not allowed') !== null,
      screen.getByRole('button', { name: 'Restore Wildflower App Catalog' }) !== null,
      store.storedHomeScreen(),
    ]).toEqual([true, true, Option.some(HomeScreen.make([]))])
  })
})

describe('Settings → Apps, resetting the home screen', () => {
  // jsdom does not implement the native <dialog>; stub the two methods
  // `ConfirmDialog` drives for these tests.
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function showModal(): void {
      this.setAttribute('open', '')
    }
    HTMLDialogElement.prototype.close = function close(): void {
      this.removeAttribute('open')
      this.dispatchEvent(new Event('close'))
    }
  })

  /** A home screen arranged by hand: the Server Docs, a bookmark, and Lister's app kept off. */
  const arranged: HomeScreen.Type = {
    entries: [HomeScreen.makeApp(SERVER_DOCS.softwareId), clinic],
    keptOff: [LISTER.softwareId],
  }

  /**
   * A server keeping `arranged`, with `setUpApps` set up (the apps it came
   * with and Lister's, unless given) and its own catalog, answering first
   * with `answerFirst` when given.
   */
  const serving = ({
    setUpApps = [APP_CATALOG, SERVER_DOCS, LISTER],
    answerFirst,
  }: {
    readonly setUpApps?: readonly SetUpApp[]
    readonly answerFirst?: (request: ServerRequest) => Option.Option<Response | Promise<Response>>
  } = {}): ReturnType<typeof homeScreenStore> => {
    const store = homeScreenStore(Option.some(storedHomeScreenResource(arranged, 1)))
    stubServer((request) =>
      Option.fromNullable(answerFirst).pipe(
        Option.flatMap((answer) => answer(request)),
        Option.orElse(() => store.answer(request)),
        Option.orElse(() => listingClients(setUpApps)(request)),
        Option.orElse(() => servingServerCatalog(request)),
        Option.getOrElse(() => servingNothingElse(request))
      )
    )
    return store
  }

  /**
   * A server whose first write fails, and whose second waits until
   * `releaseWrite`, so the page shows it saving.
   */
  const servingFailedThenHeldWrite = (): {
    readonly store: ReturnType<typeof homeScreenStore>
    readonly releaseWrite: () => void
  } => {
    let releaseWrite = (): void => undefined
    const writeReleased = new Promise<void>((resolve) => {
      releaseWrite = resolve
    })
    let writes = 0
    const store = serving({
      answerFirst: (request) => {
        if (request.method !== 'PUT') return Option.none()
        writes += 1
        return writes === 1
          ? Option.some(new Response('', { status: 500 }))
          : store.answer(request).pipe(Option.map((answer) => writeReleased.then(() => answer)))
      },
    })
    return { store, releaseWrite }
  }

  /** A server error for requests to `path`. */
  const failing =
    (failingPath: string) =>
    ({ path }: ServerRequest): Option.Option<Response> =>
      path === failingPath ? Option.some(new Response('', { status: 500 })) : Option.none()

  /** The Reset home screen button. */
  const resetButton = (): HTMLElement => screen.getByRole('button', { name: 'Reset home screen' })

  /** Clicks Reset home screen once the home screen shows, then confirms it in the dialog. */
  const resetAndConfirm = async (): Promise<void> => {
    await screen.findByText('My clinic')
    fireEvent.click(resetButton())
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset home screen' }))
  }

  test('asks first, saying what is lost and that apps stay set up, then writes the first home screen over the version read, focus going to the list', async () => {
    const store = serving()
    renderAppsList()
    await screen.findByText('My clinic')

    fireEvent.click(resetButton())
    const dialog = await screen.findByRole('dialog')
    expect([dialog.textContent, store.writes()]).toEqual([
      expect.stringContaining(
        'Your home screen’s apps, bookmarks and the apps you chose to keep off it are cleared. It starts again with the apps that came with your server, and Home offers the other apps set up on your server again. Apps stay set up on your server. This can’t be undone.'
      ),
      [],
    ])
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset home screen' }))

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(FIRST_HOME_SCREEN))
    })
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('On your home screen')
    })
    expect([store.writes(), screen.queryByText('My clinic')]).toEqual([
      [{ method: 'PUT', path: '/Basic/home', ifMatch: 'W/"1"' }],
      null,
    ])
  })

  test('with no app set up on the server, empties the home screen, focus going to the line saying so', async () => {
    const store = serving({ setUpApps: [] })
    renderAppsList()

    await resetAndConfirm()

    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Nothing is on your home screen.')
    })
    expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([])))
  })

  test('writes nothing when the reader cancels: the next change is the only write', async () => {
    const store = serving()
    renderAppsList()
    await screen.findByText('My clinic')

    fireEvent.click(resetButton())
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' })
    )
    fireEvent.click(
      await screen.findByRole('button', { name: `Add ${LISTER.name} to home screen` })
    )

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(HomeScreen.withApp(arranged, LISTER.softwareId))
      )
    })
    expect(store.writes()).toEqual([{ method: 'PUT', path: '/Basic/home', ifMatch: 'W/"1"' }])
  })

  test('says above its button that a home screen changed elsewhere first wasn’t reset, and shows the latest', async () => {
    const store = serving()
    renderAppsList()
    await screen.findByText('My clinic')

    // Meanwhile, in another tab: the bookmark taken off.
    store.changeElsewhere(HomeScreen.make([HomeScreen.makeApp(SERVER_DOCS.softwareId)]))
    await resetAndConfirm()

    const alert = await screen.findByText(
      /Your home screen wasn’t reset. It was changed in another tab or on another device/
    )
    await waitFor(() => {
      expect(screen.queryByText('My clinic')).toBeNull()
    })
    expect([
      alert.compareDocumentPosition(resetButton()) & Node.DOCUMENT_POSITION_FOLLOWING,
      store.storedHomeScreen(),
    ]).toEqual([
      Node.DOCUMENT_POSITION_FOLLOWING,
      Option.some(HomeScreen.make([HomeScreen.makeApp(SERVER_DOCS.softwareId)])),
    ])
  })

  test('says above its button that a failed save reset nothing, focus going back to the button, and asking again clears it', async () => {
    const store = serving({
      answerFirst: ({ method }) =>
        method === 'PUT' ? Option.some(new Response('', { status: 500 })) : Option.none(),
    })
    renderAppsList()

    await resetAndConfirm()

    const alert = await screen.findByText('Your home screen wasn’t reset. Try again in a moment.')
    await waitFor(() => {
      expect(document.activeElement).toBe(resetButton())
    })
    expect([
      alert.compareDocumentPosition(resetButton()) & Node.DOCUMENT_POSITION_FOLLOWING,
      store.storedHomeScreen(),
      screen.getByText('My clinic') !== null,
    ]).toEqual([Node.DOCUMENT_POSITION_FOLLOWING, Option.some(arranged), true])

    fireEvent.click(resetButton())
    await screen.findByRole('dialog')
    expect(screen.queryByText('Your home screen wasn’t reset. Try again in a moment.')).toBeNull()
  })

  test('sends focus back to its button once after a failure: a later Add still sends it to the list', async () => {
    const { store, releaseWrite } = servingFailedThenHeldWrite()
    renderAppsList()

    await resetAndConfirm()
    await waitFor(() => {
      expect(document.activeElement).toBe(resetButton())
    })
    fireEvent.click(screen.getByRole('button', { name: `Add ${LISTER.name} to home screen` }))
    await waitFor(() => {
      expect(resetButton()).toHaveProperty('disabled', true)
    })
    releaseWrite()

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(HomeScreen.withApp(arranged, LISTER.softwareId))
      )
    })
    await waitFor(() => {
      expect(resetButton()).toHaveProperty('disabled', false)
    })
    expect(document.activeElement?.textContent).toBe('On your home screen')
  })

  test('after a failure, a later change made elsewhere on the page leaves focus where the reader put it', async () => {
    const { store, releaseWrite } = servingFailedThenHeldWrite()
    const queryClient = renderAppsList()
    // Another part of the page, changing the home screen through the same queue.
    const elsewhere: { changes?: ReturnType<typeof useHomeScreenChanges> } = {}
    const ElsewhereOnPage = (): null => {
      elsewhere.changes = useHomeScreenChanges()
      return null
    }
    renderInDom(
      <QueryClientProvider client={queryClient}>
        <ElsewhereOnPage />
      </QueryClientProvider>
    )

    await resetAndConfirm()
    await waitFor(() => {
      expect(document.activeElement).toBe(resetButton())
    })
    const addBookmark = screen.getByRole('link', { name: 'Add bookmark' })
    addBookmark.focus()
    act(() => {
      elsewhere.changes?.changeHomeScreen((homeScreen) =>
        HomeScreen.withApp(homeScreen, LISTER.softwareId)
      )
    })
    await waitFor(() => {
      expect(resetButton()).toHaveProperty('disabled', true)
    })
    releaseWrite()

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(HomeScreen.withApp(arranged, LISTER.softwareId))
      )
    })
    await waitFor(() => {
      expect(resetButton()).toHaveProperty('disabled', false)
    })
    expect(document.activeElement).toBe(addBookmark)
  })

  test('a later change starting clears the reset’s failure, so a failed Add shows its own notice alone', async () => {
    const store = serving({
      answerFirst: ({ method }) =>
        method === 'PUT' ? Option.some(new Response('', { status: 500 })) : Option.none(),
    })
    renderAppsList()

    await resetAndConfirm()
    await screen.findByText('Your home screen wasn’t reset. Try again in a moment.')
    fireEvent.click(screen.getByRole('button', { name: `Add ${LISTER.name} to home screen` }))

    await screen.findByText('Your change wasn’t saved. Try again in a moment.')
    expect([
      screen.getAllByRole('alert').map(({ textContent }) => textContent),
      store.storedHomeScreen(),
    ]).toEqual([
      ['⚠Error: Your change wasn’t saved. Try again in a moment.'],
      Option.some(arranged),
    ])
  })

  test('names the hidden entries of a newer launcher among what it clears', async () => {
    const store = homeScreenStore(
      Option.some(
        storedHomeScreenResource(
          {
            ...arranged,
            entries: [...arranged.entries, { type: 'unknown-entry', json: { type: 'folder' } }],
          },
          1
        )
      )
    )
    stubServer((request) =>
      store.answer(request).pipe(
        Option.orElse(() => listingClients([APP_CATALOG, SERVER_DOCS])(request)),
        Option.orElse(() => servingServerCatalog(request)),
        Option.getOrElse(() => servingNothingElse(request))
      )
    )
    renderAppsList()
    await screen.findByText('1 item from a newer version of the launcher is hidden.')

    fireEvent.click(resetButton())

    expect((await screen.findByRole('dialog')).textContent).toContain(
      'Your home screen’s apps, bookmarks and the apps you chose to keep off it are cleared. The 1 item from a newer version of the launcher, hidden here, goes too. It starts again'
    )
  })

  test('writes nothing and says so when the server’s own catalog can’t be read', async () => {
    const store = serving({ answerFirst: failing('/apps') })
    renderAppsList()

    await resetAndConfirm()

    await screen.findByText('Your home screen wasn’t reset. Try again in a moment.')
    expect([store.writes(), store.storedHomeScreen()]).toEqual([[], Option.some(arranged)])
  })

  test('writes nothing and says so when the apps set up on the server can’t be read', async () => {
    const store = serving({ answerFirst: failing('/authorization/clients') })
    renderAppsList()

    await resetAndConfirm()

    // The read of the apps set up is tried once more, after a second's wait.
    await screen.findByText(
      'Your home screen wasn’t reset. Try again in a moment.',
      {},
      { timeout: 3000 }
    )
    expect([store.writes(), store.storedHomeScreen()]).toEqual([[], Option.some(arranged)])
  })
})
