import { useQuery } from '@tanstack/react-query'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { HomeScreen, HomeScreenText } from '@wildflowerhealthio/apps-core-js'
import { Option } from 'effect'
import type { JSX } from 'react'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

// The root context the `useRouteContext` mock reads; its `runAuthed` is set
// below, once the test server's imports are in.
const { routeContext } = vi.hoisted(() => ({ routeContext: { runAuthed: {} } }))

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useRouteContext: ({ select }: { select: (context: unknown) => unknown }) =>
      select(routeContext),
  }
})

import {
  APP_CATALOG,
  FIRST_HOME_SCREEN,
  type HomeScreenStore,
  homeScreenStore,
  listingClients,
  renderWithQueryClient,
  SERVER_DOCS,
  type ServerAnswer,
  serverCatalogSetUpApps,
  servingNothingElse,
  servingServerCatalog,
  storedHomeScreenResource,
  stubServer,
  testRunAuthed,
} from '../stub-server.test-helpers.tsx'
import {
  type HomeScreenChanges,
  HomeScreenSaveFailure,
  useHomeScreenChanges,
} from './home-screen-changes.ts'
import { homeScreenQueryOptions } from './home-screen-query.ts'
import { HomeScreenSaveNotice } from './home-screen-save-notice.tsx'

routeContext.runAuthed = testRunAuthed

const appCatalog = HomeScreen.makeApp(APP_CATALOG.softwareId)
const serverDocs = HomeScreen.makeApp(SERVER_DOCS.softwareId)
const clinic: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: 'clinic',
  name: 'My clinic',
  subtitle: Option.none(),
  url: 'https://clinic.example/',
}

/** A new server whose `Basic` endpoints are `store`'s. */
const keeping =
  (store: HomeScreenStore): ServerAnswer =>
  (request) =>
    store.answer(request).pipe(
      Option.orElse(() => listingClients(serverCatalogSetUpApps)(request)),
      Option.orElse(() => servingServerCatalog(request)),
      Option.getOrElse(() => servingNothingElse(request))
    )

/** Two parts of one page, each changing the home screen, and what the page shows of it and of their failures. */
const pageParts: { first?: HomeScreenChanges; second?: HomeScreenChanges } = {}
const TwoParts = (): JSX.Element => {
  pageParts.first = useHomeScreenChanges()
  pageParts.second = useHomeScreenChanges()
  const { data } = useQuery(homeScreenQueryOptions(testRunAuthed))
  return (
    <>
      <HomeScreenSaveNotice saveFailure={pageParts.first.saveFailure} />
      <HomeScreenSaveNotice saveFailure={pageParts.second.saveFailure} />
      <p>{data === undefined ? 'reading' : 'read'}</p>
    </>
  )
}

/** The parts once rendered. */
const parts = (): { readonly first: HomeScreenChanges; readonly second: HomeScreenChanges } => {
  const { first, second } = pageParts
  if (first === undefined || second === undefined) throw new Error('the parts did not render')
  return { first, second }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('useHomeScreenChanges', () => {
  test('lands two quick changes from two parts of a page, each over the one before', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, serverDocs, clinic])))
    stubServer(keeping(store))
    renderWithQueryClient(<TwoParts />)
    await screen.findByText('read')

    act(() => {
      parts().first.changeHomeScreen((homeScreen) =>
        Option.getOrElse(
          HomeScreen.withEntryMoved(homeScreen, {
            movedEntryKey: HomeScreen.entryKeyOf(clinic),
            toEntryKey: HomeScreen.entryKeyOf(appCatalog),
          }),
          () => homeScreen
        )
      )
      parts().second.changeHomeScreen((homeScreen) =>
        HomeScreen.withoutEntry(homeScreen, HomeScreen.entryKeyOf(serverDocs))
      )
    })

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(
          HomeScreen.withAppKeptOff(HomeScreen.make([clinic, appCatalog]), serverDocs.softwareId)
        )
      )
    })
    expect(store.writes()).toEqual([
      { method: 'PUT', path: '/Basic/home', ifMatch: 'W/"1"' },
      { method: 'PUT', path: '/Basic/home', ifMatch: 'W/"2"' },
    ])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('a reset queued behind a change writes over the version that change stored', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([serverDocs])))
    stubServer(keeping(store))
    renderWithQueryClient(<TwoParts />)
    await screen.findByText('read')

    act(() => {
      parts().first.changeHomeScreen((homeScreen) => HomeScreen.withBookmark(homeScreen, clinic))
      void parts().second.resetHomeScreen()
    })

    await waitFor(() => {
      expect(store.writes()).toEqual([
        { method: 'PUT', path: '/Basic/home', ifMatch: 'W/"1"' },
        { method: 'PUT', path: '/Basic/home', ifMatch: 'W/"2"' },
      ])
    })
    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(FIRST_HOME_SCREEN))
    })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('a reset clears the failure of an earlier change', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([serverDocs])))
    let putsFailed = 0
    stubServer((request) => {
      if (request.method === 'PUT' && putsFailed === 0) {
        putsFailed += 1
        return new Response('', { status: 500 })
      }
      return keeping(store)(request)
    })
    renderWithQueryClient(<TwoParts />)
    await screen.findByText('read')

    act(() => {
      parts().first.changeHomeScreen((homeScreen) => HomeScreen.withBookmark(homeScreen, clinic))
    })
    await screen.findByRole('alert')
    act(() => {
      void parts().first.resetHomeScreen()
    })

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(FIRST_HOME_SCREEN))
    })
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull()
    })
  })

  test('a reset with no home screen stored yet sets up the first, and writes it once', async () => {
    const store = homeScreenStore(Option.none())
    stubServer(keeping(store))
    renderWithQueryClient(<TwoParts />)
    await screen.findByText('read')

    const stored = await parts().first.resetHomeScreen()

    expect([stored.text, store.storedHomeScreen(), store.writes()]).toEqual([
      HomeScreenText.Readable({ homeScreen: FIRST_HOME_SCREEN }),
      Option.some(FIRST_HOME_SCREEN),
      [{ method: 'POST', path: '/Basic', ifMatch: null }],
    ])
  })

  test('a reset over a home screen a newer launcher saved fails as a change does, writing nothing', async () => {
    const newer = storedHomeScreenResource(HomeScreen.make([serverDocs]), 1)
    const store = homeScreenStore(
      Option.some({
        ...newer,
        extension: [
          {
            url: 'https://launcher.wildflowerhealth.io/home-screen',
            valueString: '{"version":3,"tiles":[]}',
          },
        ],
      })
    )
    stubServer(keeping(store))
    renderWithQueryClient(<TwoParts />)
    await screen.findByText('read')

    const outcome = await parts()
      .first.resetHomeScreen()
      .then(
        () => 'reset',
        () => 'not reset'
      )

    await waitFor(() => {
      expect(parts().first.resetFailure).toEqual(
        Option.some(HomeScreenSaveFailure.FromNewerLauncher())
      )
    })
    expect([outcome, store.writes()]).toEqual(['not reset', []])
  })

  test('with no home screen yet, sets it up first, then makes the change to it', async () => {
    const store = homeScreenStore(Option.none())
    const requests = stubServer(keeping(store))
    renderWithQueryClient(<TwoParts />)
    await screen.findByText('read')

    act(() => {
      parts().first.changeHomeScreen((homeScreen) => HomeScreen.withBookmark(homeScreen, clinic))
    })

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(HomeScreen.withBookmark(FIRST_HOME_SCREEN, clinic))
      )
    })
    expect(
      requests
        .filter(({ method }) => method !== 'GET')
        .map(({ method, path }) => `${method} ${path}`)
    ).toEqual(['POST /Basic', 'PUT /Basic/home'])
  })

  test('reads again after a write that failed but landed, so the next change carries the right version', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, serverDocs])))
    let loseTheNextAnswer = true
    stubServer((request) => {
      const answer = keeping(store)(request)
      if (request.method !== 'PUT' || !loseTheNextAnswer) return answer
      loseTheNextAnswer = false
      return new Response(null, { status: 502 })
    })
    renderWithQueryClient(<TwoParts />)
    await screen.findByText('read')

    act(() => {
      parts().first.changeHomeScreen((homeScreen) =>
        HomeScreen.withoutEntry(homeScreen, HomeScreen.entryKeyOf(serverDocs))
      )
    })
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your change wasn’t saved. Try again in a moment.'
    )
    act(() => {
      parts().second.changeHomeScreen((homeScreen) => HomeScreen.withBookmark(homeScreen, clinic))
    })

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(
          HomeScreen.withAppKeptOff(HomeScreen.make([appCatalog, clinic]), serverDocs.softwareId)
        )
      )
    })
    expect(store.writes().map(({ ifMatch }) => ifMatch)).toEqual(['W/"1"', 'W/"2"'])
  })

  test('reads again when a write answers no stored resource', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([appCatalog, serverDocs])))
    stubServer((request) => {
      const answer = keeping(store)(request)
      return request.method === 'PUT' ? new Response(null, { status: 200 }) : answer
    })
    renderWithQueryClient(<TwoParts />)
    await screen.findByText('read')

    act(() => {
      parts().first.changeHomeScreen((homeScreen) =>
        HomeScreen.withoutEntry(homeScreen, HomeScreen.entryKeyOf(serverDocs))
      )
    })
    await waitFor(() => {
      expect(store.writes().length).toBe(1)
    })
    act(() => {
      parts().second.changeHomeScreen((homeScreen) => HomeScreen.withBookmark(homeScreen, clinic))
    })

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(
          HomeScreen.withAppKeptOff(HomeScreen.make([appCatalog, clinic]), serverDocs.softwareId)
        )
      )
    })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
