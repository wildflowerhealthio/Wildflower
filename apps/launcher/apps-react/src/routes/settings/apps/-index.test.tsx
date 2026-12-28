import { cleanup, render, screen } from '@testing-library/react'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  CatalogReading,
  HomeScreen,
  type StoredHomeScreen,
  WILDFLOWER_CATALOG_SOURCE,
} from '@wildflowerhealthio/apps-core-js'
import { Either, Option, ParseResult, Schema } from 'effect'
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
  Option.some({ id: 'home', versionId: '1', homeScreen: Either.right(HomeScreen.make(entries)) })

afterEach(() => {
  cleanup()
})

describe('<AppsListBody>', () => {
  test('links to Browse apps, and offers to add a bookmark', () => {
    render(<AppsListBody storedHomeScreen={storedWith([])} catalogReadings={catalogReadings} />)

    expect([
      screen.getByRole('link', { name: /Browse apps/ }).getAttribute('href'),
      screen.getByRole('link', { name: 'Add bookmark' }).getAttribute('href'),
    ]).toEqual(['/settings/apps/browse', '/settings/apps/new'])
  })

  test('lists the home screen’s entries in its order: an app by its catalog name, a bookmark linking to its page', () => {
    const missing: HomeScreen.CatalogApp = {
      type: 'catalog-app',
      catalog: WILDFLOWER_CATALOG_SOURCE.baseUrl.href,
      id: '00000000-0000-4000-8000-000000000000',
    }
    render(
      <AppsListBody
        storedHomeScreen={storedWith([
          {
            type: 'catalog-app',
            catalog: WILDFLOWER_CATALOG_SOURCE.baseUrl.href,
            id: medications?.id ?? '',
          },
          clinic,
          missing,
        ])}
        catalogReadings={catalogReadings}
      />
    )

    expect([
      screen.getByText('Wildflower Medications').closest('a'),
      screen.getByText('My clinic').closest('a')?.getAttribute('href'),
      screen.getByText('An app no longer listed').closest('a'),
      screen.getByText('app-catalog.wildflowerhealth.io no longer lists it.').textContent,
    ]).toEqual([
      null,
      '/settings/apps/clinic-bookmark',
      null,
      'app-catalog.wildflowerhealth.io no longer lists it.',
    ])
  })

  test('says so when the home screen can’t be read', () => {
    render(
      <AppsListBody
        storedHomeScreen={Option.some({
          id: 'home',
          versionId: '1',
          homeScreen: Either.left(
            new ParseResult.ParseError({ issue: new ParseResult.Forbidden(Schema.String.ast, 1) })
          ),
        })}
        catalogReadings={catalogReadings}
      />
    )

    expect(screen.getByRole('alert').textContent).toBe(
      'Your home screen couldn’t be read. Open Home to start a new one.'
    )
  })
})
