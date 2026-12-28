import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import {
  type CatalogReading,
  HomeScreen,
  findListedApp,
  type StoredHomeScreen,
} from '@wildflowerhealthio/apps-core-js'
import {
  AsyncErrorView,
  ItemList,
  PageHeader,
  type ItemListItem,
} from '@wildflowerhealthio/react-tundraish'
import { Array, Match, Option } from 'effect'
import type { JSX } from 'react'

import { catalogReadingsQueryOptions } from '../../../catalog-apps/catalog-readings-query.ts'
import { LAUNCHER_CATALOG_SOURCES } from '../../../catalog-apps/catalog-sources.ts'
import {
  homeScreenQueryOptions,
  useStoredHomeScreen,
} from '../../../home-screen/home-screen-query.ts'
import {
  DAMAGED_MESSAGE,
  FROM_NEWER_LAUNCHER_MESSAGE,
} from '../../../home-screen/home-screen-save-notice.tsx'
import { unavailableAppNameOf } from '../../../home-screen/unavailable-app-name.ts'
import { UnknownEntriesNote } from '../../../home-screen/unknown-entries-note.tsx'

/** The row of one home-screen entry: a bookmark links to its page; a catalog app shows its name. */
const entryItemOf =
  (catalogReadings: readonly CatalogReading[]) =>
  (entry: HomeScreen.KnownEntry): ItemListItem =>
    Match.value(entry).pipe(
      Match.when({ type: 'bookmark' }, (bookmark) => ({
        id: HomeScreen.entryKeyOf(bookmark),
        title: bookmark.name,
        subtitle: Option.getOrElse(bookmark.subtitle, () => new URL(bookmark.url).host),
        href: `/settings/apps/${bookmark.id}`,
      })),
      Match.when({ type: 'catalog-app' }, (catalogApp) =>
        findListedApp(catalogReadings, catalogApp).pipe(
          Option.map((app): ItemListItem => ({
            id: HomeScreen.entryKeyOf(catalogApp),
            title: app.name,
            subtitle: app.publisher.name,
          })),
          Option.getOrElse((): ItemListItem => ({
            id: HomeScreen.entryKeyOf(catalogApp),
            title: unavailableAppNameOf(catalogApp),
          }))
        )
      ),
      Match.exhaustive
    )

/** The home screen's entries, in its order, and how many this build doesn't show. */
const HomeScreenEntries = ({
  homeScreen,
  catalogReadings,
}: {
  readonly homeScreen: HomeScreen.Type
  readonly catalogReadings: readonly CatalogReading[]
}): JSX.Element => {
  const knownEntries = HomeScreen.knownEntriesOf(homeScreen)
  return (
    <>
      {Array.isNonEmptyReadonlyArray(knownEntries) ? (
        <ItemList
          title="On your home screen"
          maxLines={2}
          items={Array.map(knownEntries, entryItemOf(catalogReadings))}
        />
      ) : (
        <p className="text-body-2">Nothing is on your home screen.</p>
      )}
      <UnknownEntriesNote homeScreen={homeScreen} />
    </>
  )
}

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
            // A tap target of at least 44px each way, whatever the glyph's size.
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              minWidth: '44px',
              minHeight: '44px',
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
      {storedHomeScreen.pipe(
        Option.map(({ text }) =>
          Match.value(text).pipe(
            Match.tag('Readable', ({ homeScreen }) => (
              <HomeScreenEntries
                key="entries"
                homeScreen={homeScreen}
                catalogReadings={catalogReadings}
              />
            )),
            Match.tag('FromNewerLauncher', () => (
              <p key="newer" className="text-body-2" role="alert">
                {FROM_NEWER_LAUNCHER_MESSAGE}
              </p>
            )),
            Match.tag('Damaged', () => (
              <p key="damaged" className="text-body-2" role="alert">
                {DAMAGED_MESSAGE} Open Home to start a new one.
              </p>
            )),
            Match.exhaustive
          )
        ),
        Option.getOrElse(() => (
          <p key="none" className="text-body-2">
            Open Home to set up your home screen.
          </p>
        ))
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
