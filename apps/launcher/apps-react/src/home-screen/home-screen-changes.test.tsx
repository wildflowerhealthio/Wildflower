import { useQuery } from '@tanstack/react-query'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  defaultAppsOf,
  HomeScreen,
  makeDefaultHomeScreen,
  WILDFLOWER_CATALOG_SOURCE,
} from '@wildflowerhealthio/apps-core-js'
import { Option, Schema } from 'effect'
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
  holdingNoClient,
  type HomeScreenStore,
  homeScreenStore,
  renderWithQueryClient,
  type ServerAnswer,
  stubCatalogAndServer,
  testRunAuthed,
} from '../stub-server.test-helpers.tsx'
import { type HomeScreenChanges, useHomeScreenChanges } from './home-screen-changes.ts'
import { homeScreenQueryOptions } from './home-screen-query.ts'
import { HomeScreenSaveNotice } from './home-screen-save-notice.tsx'

routeContext.runAuthed = testRunAuthed

const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)
const defaultApps = defaultAppsOf(bundledApps)
const catalogBaseUrl = WILDFLOWER_CATALOG_SOURCE.baseUrl

const entryOf = (name: string): HomeScreen.CatalogApp => {
  const app = bundledApps.find((bundledApp) => bundledApp.name === name)
  if (app === undefined) throw new Error(`the bundled catalog has no ${name}`)
  return HomeScreen.makeCatalogApp(
    { catalog: catalogBaseUrl.href, id: app.id },
    Option.some(app.name)
  )
}
const medications = entryOf('Wildflower Medications')
const plots = entryOf('Wildflower Plots')
const medicationViewer = entryOf('Medication Viewer')
const clinic: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: 'clinic',
  name: 'My clinic',
  subtitle: Option.none(),
  url: 'https://clinic.example/',
}

/** A server whose `Basic` endpoints are `store`'s, registering every client it is sent. */
const keeping =
  (store: HomeScreenStore): ServerAnswer =>
  (request) =>
    Option.getOrElse(store.answer(request), () =>
      request.method === 'POST' ? Response.json({}, { status: 201 }) : holdingNoClient(request)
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
    const store = homeScreenStore(Option.some(HomeScreen.make([medications, plots, clinic])))
    stubCatalogAndServer([], keeping(store))
    renderWithQueryClient(<TwoParts />)
    await screen.findByText('read')

    act(() => {
      parts().first.changeHomeScreen((homeScreen) =>
        Option.getOrElse(
          HomeScreen.withEntryMoved(homeScreen, {
            movedEntryKey: HomeScreen.entryKeyOf(clinic),
            toEntryKey: HomeScreen.entryKeyOf(medications),
          }),
          () => homeScreen
        )
      )
      parts().second.changeHomeScreen((homeScreen) =>
        HomeScreen.withoutEntry(homeScreen, HomeScreen.entryKeyOf(plots))
      )
    })

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([clinic, medications])))
    })
    expect(store.writes()).toEqual([
      { method: 'PUT', path: '/Basic/home', ifMatch: 'W/"1"' },
      { method: 'PUT', path: '/Basic/home', ifMatch: 'W/"2"' },
    ])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('with no home screen yet, sets it up first, then makes the change to it', async () => {
    const store = homeScreenStore(Option.none())
    const requests = stubCatalogAndServer([], keeping(store))
    renderWithQueryClient(<TwoParts />)
    await screen.findByText('read')

    act(() => {
      parts().first.changeHomeScreen((homeScreen) =>
        HomeScreen.withCatalogApp(homeScreen, medicationViewer)
      )
    })

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(
        Option.some(
          HomeScreen.withCatalogApp(
            makeDefaultHomeScreen(catalogBaseUrl, defaultApps),
            medicationViewer
          )
        )
      )
    })
    expect(
      requests
        .filter(({ method }) => method !== 'GET')
        .map(({ method, path }) => `${method} ${path}`)
    ).toEqual([
      ...defaultApps.map(() => 'POST /authorization/register'),
      'POST /Basic',
      'PUT /Basic/home',
    ])
  })

  test('reads again after a write that failed but landed, so the next change carries the right version', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([medications, plots])))
    let loseTheNextAnswer = true
    stubCatalogAndServer([], (request) => {
      const answer = keeping(store)(request)
      if (request.method !== 'PUT' || !loseTheNextAnswer) return answer
      loseTheNextAnswer = false
      return new Response(null, { status: 502 })
    })
    renderWithQueryClient(<TwoParts />)
    await screen.findByText('read')

    act(() => {
      parts().first.changeHomeScreen((homeScreen) =>
        HomeScreen.withoutEntry(homeScreen, HomeScreen.entryKeyOf(plots))
      )
    })
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Your change wasn’t saved. Try again in a moment.'
    )
    act(() => {
      parts().second.changeHomeScreen((homeScreen) => HomeScreen.withBookmark(homeScreen, clinic))
    })

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([medications, clinic])))
    })
    expect(store.writes().map(({ ifMatch }) => ifMatch)).toEqual(['W/"1"', 'W/"2"'])
  })

  test('reads again when a write answers no stored resource', async () => {
    const store = homeScreenStore(Option.some(HomeScreen.make([medications, plots])))
    stubCatalogAndServer([], (request) => {
      const answer = keeping(store)(request)
      return request.method === 'PUT' ? new Response(null, { status: 200 }) : answer
    })
    renderWithQueryClient(<TwoParts />)
    await screen.findByText('read')

    act(() => {
      parts().first.changeHomeScreen((homeScreen) =>
        HomeScreen.withoutEntry(homeScreen, HomeScreen.entryKeyOf(plots))
      )
    })
    await waitFor(() => {
      expect(store.writes().length).toBe(1)
    })
    act(() => {
      parts().second.changeHomeScreen((homeScreen) => HomeScreen.withBookmark(homeScreen, clinic))
    })

    await waitFor(() => {
      expect(store.storedHomeScreen()).toEqual(Option.some(HomeScreen.make([medications, clinic])))
    })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
