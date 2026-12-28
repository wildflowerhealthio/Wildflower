import { cleanup, render, screen } from '@testing-library/react'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  CatalogReading,
  HomeScreen,
  HomeScreenText,
  type StoredHomeScreen,
  WILDFLOWER_CATALOG_SOURCE,
} from '@wildflowerhealthio/apps-core-js'
import { Option, Schema } from 'effect'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

// `index.tsx` calls `createFileRoute(...)` at import and its rows render
// TanStack `<Link>`s; stub both so the body renders without a `RouterProvider`.
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    createFileRoute: () => (config: unknown) => config,
    Link: ({ to, children, ...rest }: { to?: string; children?: ReactNode }) => (
      <a href={to} {...rest}>
        {children}
      </a>
    ),
  }
})

import { AppsListBody } from './index.tsx'

const bundledApps = Schema.decodeUnknownSync(AppCatalog.Catalog)(
  Option.getOrThrow(WILDFLOWER_CATALOG_SOURCE.bundledCatalogJson)
)
const [medications] = bundledApps
const catalogReadings = [
  CatalogReading.Live({ baseUrl: WILDFLOWER_CATALOG_SOURCE.baseUrl, apps: bundledApps }),
]

const clinic: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: 'clinic-bookmark',
  name: 'My clinic',
  subtitle: Option.none(),
  url: 'https://clinic.example/book',
}

/** The home screen stored as holding `entries`. */
const storedWith = (entries: readonly HomeScreen.Entry[]): Option.Option<StoredHomeScreen> =>
  storedText(HomeScreenText.Readable({ homeScreen: HomeScreen.make(entries) }))

/** A stored home screen whose text holds `text`. */
const storedText = (text: HomeScreenText): Option.Option<StoredHomeScreen> =>
  Option.some({ id: 'home', versionId: '1', text, resource: {} })

afterEach(() => {
  cleanup()
})

describe('<AppsListBody>', () => {
  test('links to Browse apps, and offers to add a bookmark', () => {
    render(
      <AppsListBody
        storedHomeScreen={storedWith([])}
        catalogReadings={catalogReadings}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
      />
    )

    expect([
      screen.getByRole('link', { name: /Browse apps/ }).getAttribute('href'),
      screen.getByRole('link', { name: 'Add bookmark' }).getAttribute('href'),
    ]).toEqual(['/settings/apps/browse', '/settings/apps/new'])
  })

  test('lists the home screen’s entries in its order: an app by its catalog name, a bookmark linking to its page', () => {
    const missing = HomeScreen.makeCatalogApp(
      {
        catalog: WILDFLOWER_CATALOG_SOURCE.baseUrl.href,
        id: '00000000-0000-4000-8000-000000000000',
      },
      Option.none()
    )
    render(
      <AppsListBody
        storedHomeScreen={storedWith([
          HomeScreen.makeCatalogApp(
            { catalog: WILDFLOWER_CATALOG_SOURCE.baseUrl.href, id: medications?.id ?? '' },
            Option.none()
          ),
          clinic,
          missing,
          { type: 'unknown-entry', json: { type: 'folder' } },
        ])}
        catalogReadings={catalogReadings}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
      />
    )

    expect([
      screen.getByText('Wildflower Medications').closest('a'),
      screen.getByText('My clinic').closest('a')?.getAttribute('href'),
      screen.getByText('Wildflower’s app catalog no longer lists this app.').closest('a'),
      screen.getByText('1 item from a newer version of the launcher is hidden.').textContent,
    ]).toEqual([
      null,
      '/settings/apps/clinic-bookmark',
      null,
      '1 item from a newer version of the launcher is hidden.',
    ])
  })

  test('says what it can of a home screen it can’t list', () => {
    const shown = [
      Option.none(),
      storedText(HomeScreenText.FromNewerLauncher({ version: 2 })),
      storedText(HomeScreenText.Damaged({ reason: 'not JSON' })),
    ].map((storedHomeScreen) => {
      const { unmount } = render(
        <AppsListBody
          storedHomeScreen={storedHomeScreen}
          catalogReadings={catalogReadings}
          serverHasWhatTheLauncherNeeds={Option.some(true)}
        />
      )
      const text = screen.getByText(/home screen/i, { selector: 'p:not(.text-body-3)' }).textContent
      unmount()
      return text
    })
    expect(shown).toEqual([
      'Open Home to set up your home screen.',
      'Your home screen was saved by a newer version of the launcher. This version can’t show or change it.',
      'Your saved home screen is damaged and can’t be shown. Open Home to start a new one.',
    ])
  })

  test('offers no way to add a bookmark to a home screen it can’t change', () => {
    const offered = [
      storedText(HomeScreenText.FromNewerLauncher({ version: 2 })),
      storedText(HomeScreenText.Damaged({ reason: 'not JSON' })),
    ].map((storedHomeScreen) => {
      const { unmount } = render(
        <AppsListBody
          storedHomeScreen={storedHomeScreen}
          catalogReadings={catalogReadings}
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
        catalogReadings={catalogReadings}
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
        catalogReadings={catalogReadings}
        serverHasWhatTheLauncherNeeds={Option.some(true)}
        focusesEntries
      />
    )

    expect(document.activeElement?.textContent).toBe('On your home screen')
  })
})
