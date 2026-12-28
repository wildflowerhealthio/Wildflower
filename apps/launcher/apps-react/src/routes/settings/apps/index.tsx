import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import {
  type CatalogReading,
  HomeScreen,
  listedAppOf,
  type StoredHomeScreen,
} from '@wildflowerhealthio/apps-core-js'
import {
  AsyncErrorView,
  ItemList,
  PageHeader,
  type ItemListItem,
} from '@wildflowerhealthio/react-tundraish'
import { Array, Either, Match, Option } from 'effect'
import type { JSX } from 'react'

import { catalogReadingsQueryOptions } from '../../../catalog-apps/catalog-readings-query.ts'
import { LAUNCHER_CATALOG_SOURCES } from '../../../catalog-apps/catalog-sources.ts'
import {
  homeScreenQueryOptions,
  useStoredHomeScreen,
} from '../../../home-screen/home-screen-query.ts'

/** The row of one home-screen entry: a bookmark links to its page; a catalog app shows its name. */
const entryItemOf =
  (catalogReadings: readonly CatalogReading[]) =>
  (entry: HomeScreen.Entry): ItemListItem =>
    Match.value(entry).pipe(
      Match.when({ type: 'bookmark' }, ({ id, name, subtitle, url }) => ({
        id,
        title: name,
        subtitle: Option.getOrElse(subtitle, () => new URL(url).host),
        href: `/settings/apps/${id}`,
      })),
      Match.when({ type: 'catalog-app' }, (catalogApp) =>
        listedAppOf(catalogReadings, catalogApp).pipe(
          Option.map((app): ItemListItem => ({
            id: catalogApp.id,
            title: app.name,
            subtitle: app.publisher.name,
          })),
          Option.getOrElse((): ItemListItem => ({
            id: catalogApp.id,
            title: 'An app no longer listed',
            subtitle: `${new URL(catalogApp.catalog).host} no longer lists it.`,
          }))
        )
      ),
      Match.exhaustive
    )

interface AppsListBodyProps {
  readonly storedHomeScreen: Option.Option<StoredHomeScreen>
  readonly catalogReadings: readonly CatalogReading[]
}

/**
 * The apps settings landing: Browse apps, where apps are added and removed,
 * then the home screen's entries in its order, each bookmark linking to its
 * page. A catalog app's name and address are its catalog's, so its row
 * links nowhere. The header's "+" adds a bookmark; arranging the home
 * screen is Home's edit mode. Presentational + prop-driven so it renders in
 * tests without the route loader.
 */
const AppsListBody = ({ storedHomeScreen, catalogReadings }: AppsListBodyProps): JSX.Element => {
  const entries = storedHomeScreen.pipe(
    Option.map(({ homeScreen }) => homeScreen),
    Option.getOrElse(() => Either.right(HomeScreen.make([])))
  )
  return (
    <>
      <PageHeader
        title="Apps"
        backHref="/settings"
        backLabel="Settings"
        actions={
          <Link
            to="/settings/apps/new"
            className="button-1 ghost"
            aria-label="Add bookmark"
            title="Add bookmark"
            style={{
              fontWeight: 500,
              fontSize: 'var(--font-size-5)',
              color: 'var(--button-color-foreground)',
              textDecoration: 'none',
            }}
          >
            <span aria-hidden="true">＋</span>
          </Link>
        }
      />
      <p className="text-body-3">
        The apps and bookmarks on your home screen. Browse apps to add or remove apps; tap a
        bookmark to edit it.
      </p>
      <ItemList
        items={[
          {
            id: 'browse',
            title: 'Browse apps',
            subtitle: 'Find apps that work with your server',
            href: '/settings/apps/browse',
          },
        ]}
      />
      {Match.value(entries).pipe(
        Match.tag('Left', () => (
          <p className="text-body-2" role="alert">
            Your home screen couldn’t be read. Open Home to start a new one.
          </p>
        )),
        Match.tag('Right', ({ right: homeScreen }) =>
          Array.isNonEmptyReadonlyArray(homeScreen.entries) ? (
            <ItemList
              title="On your home screen"
              maxLines={2}
              items={Array.map(homeScreen.entries, entryItemOf(catalogReadings))}
            />
          ) : (
            <p className="text-body-2">Nothing is on your home screen yet.</p>
          )
        ),
        Match.exhaustive
      )}
    </>
  )
}

const AppsListScreen = (): JSX.Element => {
  const { data: storedHomeScreen } = useStoredHomeScreen()
  const { data: catalogReadings } = useSuspenseQuery(
    catalogReadingsQueryOptions(LAUNCHER_CATALOG_SOURCES)
  )
  return <AppsListBody storedHomeScreen={storedHomeScreen} catalogReadings={catalogReadings} />
}

/**
 * The `/settings/apps/` landing file route. The `/settings` `beforeLoad` gate
 * guarantees a token before this loader runs, which reads the home screen and
 * the catalogs its apps are named from; failures propagate to
 * `errorComponent`.
 */
const Route = createFileRoute('/settings/apps/')({
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.query({
        ...homeScreenQueryOptions(context.runAuthed),
        staleTime: 'static',
      }),
      context.queryClient.query({
        ...catalogReadingsQueryOptions(LAUNCHER_CATALOG_SOURCES),
        staleTime: 'static',
      }),
    ]),
  component: AppsListScreen,
  errorComponent: ({ error }) => <AsyncErrorView error={error} title="Apps" />,
})

export { AppsListBody, Route }
