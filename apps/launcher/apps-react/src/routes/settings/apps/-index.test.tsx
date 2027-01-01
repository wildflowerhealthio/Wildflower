import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { HomeScreen, HomeScreenText, type StoredHomeScreen } from '@wildflowerhealthio/apps-core-js'
import { Option } from 'effect'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

// `index.tsx` calls `createFileRoute(...)` at import and its rows render
// TanStack `<Link>`s; stub both so the body renders without a `RouterProvider`.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    createFileRoute: () => (config: unknown) => config,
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

import { APP_CATALOG, SERVER_DOCS } from '../../../stub-server.test-helpers.tsx'
import { AppsListBody } from './index.tsx'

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
  isSaving: false,
  saveFailure: Option.none(),
})

afterEach(() => {
  cleanup()
})

describe('<AppsListBody>', () => {
  test('opens the App Catalog, where apps are added, when it is set up, and offers to add a bookmark', () => {
    render(
      <AppsListBody
        storedHomeScreen={storedWith([])}
        setUpApps={[APP_CATALOG, SERVER_DOCS]}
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

  test('says where apps are added when the App Catalog isn’t set up', () => {
    render(
      <AppsListBody
        storedHomeScreen={storedWith([])}
        setUpApps={[SERVER_DOCS]}
        homeScreenEdits={homeScreenEditsRecording()}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
      />
    )

    expect([
      screen.getByText(/Apps are added to your server/).textContent,
      screen.queryByRole('link', { name: 'Open the App Catalog' }),
    ]).toEqual(['Apps are added to your server in the App Catalog.', null])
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
        setUpApps={[SERVER_DOCS]}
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
        setUpApps={[SERVER_DOCS, LISTER, APP_CATALOG]}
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
        setUpApps={[LISTER]}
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
          setUpApps={[LISTER]}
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
          setUpApps={[]}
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
        setUpApps={[APP_CATALOG]}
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
        setUpApps={[]}
        homeScreenEdits={homeScreenEditsRecording()}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
        focusesEntries
      />
    )

    expect(document.activeElement?.textContent).toBe('On your home screen')
  })
})
