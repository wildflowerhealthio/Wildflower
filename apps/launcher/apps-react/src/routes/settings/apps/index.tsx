import { useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import {
  type CatalogReading,
  HomeScreen,
  HomeScreenText,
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
import { type JSX, useEffect, useRef } from 'react'

import { catalogReadingsQueryOptions } from '../../../catalog-apps/catalog-readings-query.ts'
import { LAUNCHER_CATALOG_SOURCES } from '../../../catalog-apps/catalog-sources.ts'
import {
  homeScreenCanBeChanged,
  homeScreenQueryOptions,
  useStoredHomeScreen,
} from '../../../home-screen/home-screen-query.ts'
import { HomeScreenUnchangeableNotice } from '../../../home-screen/home-screen-save-notice.tsx'
import { ServerNeedsUpdate } from '../../../home-screen/server-needs-update.tsx'
import { unavailableAppNameOf } from '../../../home-screen/unavailable-app-name.ts'
import { UnknownEntriesNote } from '../../../home-screen/unknown-entries-note.tsx'
import { useServerHasWhatTheLauncherNeeds } from '../../../server-support-query.ts'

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
  focusesEntries,
}: {
  readonly homeScreen: HomeScreen.Type
  readonly catalogReadings: readonly CatalogReading[]
  readonly focusesEntries: boolean
}): JSX.Element => {
  const knownEntries = HomeScreen.knownEntriesOf(homeScreen)
  // Coming back from a bookmark's page, focus lands where its row was, not at
  // the top of the page.
  const entriesHeadingRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (focusesEntries) entriesHeadingRef.current?.focus()
  }, [focusesEntries])
  return (
    <>
      {Array.isNonEmptyReadonlyArray(knownEntries) ? (
        <ItemList
          title={
            <span ref={entriesHeadingRef} tabIndex={-1}>
              On your home screen
            </span>
          }
          maxLines={2}
          items={Array.map(knownEntries, entryItemOf(catalogReadings))}
        />
      ) : (
        <p className="text-body-2">
          <span ref={entriesHeadingRef} tabIndex={-1}>
            Nothing is on your home screen.
          </span>
        </p>
      )}
      <UnknownEntriesNote homeScreen={homeScreen} />
    </>
  )
}

interface AppsListBodyProps {
  readonly storedHomeScreen: Option.Option<StoredHomeScreen>
  readonly catalogReadings: readonly CatalogReading[]
  /** Whether the server advertises everything the launcher needs, once known. */
  readonly serverHasWhatTheLauncherNeeds: Option.Option<boolean>
  /** Whether focus goes to the home screen's entries, as on coming back from a bookmark. */
  readonly focusesEntries?: boolean
}

/**
 * The apps settings landing: Browse apps, where apps are added and removed,
 * then the home screen's entries in its order, each bookmark linking to its
 * page. A catalog app's name and address are its catalog's, so its row
 * links nowhere. The header's "+" adds a bookmark; arranging the home
 * screen is Home's edit mode. Presentational + prop-driven so it renders in
 * tests without the route loader.
 */
const AppsListBody = ({
  storedHomeScreen,
  catalogReadings,
  serverHasWhatTheLauncherNeeds,
  focusesEntries = false,
}: AppsListBodyProps): JSX.Element => {
  const serverNeedsUpdate = Option.contains(serverHasWhatTheLauncherNeeds, false)
  return (
    <>
      <PageHeader
        title="Apps"
        backHref="/settings"
        backLabel="Settings"
        actions={
          homeScreenCanBeChanged(storedHomeScreen) && !serverNeedsUpdate ? (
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
          ) : undefined
        }
      />
      <p className="text-body-3">
        The apps and bookmarks on your home screen. Browse apps to add or remove apps; tap a
        bookmark to edit it.
      </p>
      {serverNeedsUpdate ? (
        <ServerNeedsUpdate />
      ) : (
        <>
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
          <HomeScreenUnchangeableNotice storedHomeScreen={storedHomeScreen} />
          {storedHomeScreen.pipe(
            Option.flatMap(({ text }) =>
              HomeScreenText.$is('Readable')(text) ? Option.some(text.homeScreen) : Option.none()
            ),
            Option.map((homeScreen) => (
              <HomeScreenEntries
                key="entries"
                homeScreen={homeScreen}
                catalogReadings={catalogReadings}
                focusesEntries={focusesEntries}
              />
            )),
            Option.getOrElse(() =>
              Option.isNone(storedHomeScreen) ? (
                <p key="none" className="text-body-2">
                  Open Home to set up your home screen.
                </p>
              ) : null
            )
          )}
        </>
      )}
    </>
  )
}

const AppsListScreen = (): JSX.Element => {
  const { data: storedHomeScreen } = useStoredHomeScreen()
  const { data: catalogReadings } = useSuspenseQuery(
    catalogReadingsQueryOptions(LAUNCHER_CATALOG_SOURCES)
  )
  const serverSupport = useServerHasWhatTheLauncherNeeds()
  const { focus } = Route.useSearch()
  const navigate = Route.useNavigate()
  // Focus is moved once: the param goes once the entries have it (a child's
  // effect runs first), so Back or a reload doesn't move it again.
  useEffect(() => {
    if (focus === 'entries') void navigate({ search: {}, replace: true })
  }, [focus, navigate])
  return (
    <AppsListBody
      storedHomeScreen={storedHomeScreen}
      catalogReadings={catalogReadings}
      serverHasWhatTheLauncherNeeds={Option.fromNullable(serverSupport.data)}
      focusesEntries={focus === 'entries'}
    />
  )
}

/** The landing's search: `?focus=entries` when coming back from a bookmark's page. */
interface AppsListSearch {
  readonly focus?: 'entries'
}

/** Keep a `focus` param of `entries`, drop anything else. */
const validateAppsListSearch = (search: Record<string, unknown>): AppsListSearch =>
  search['focus'] === 'entries' ? { focus: 'entries' } : {}

/**
 * The `/settings/apps/` landing file route. The `/settings` `beforeLoad` gate
 * guarantees a token before this loader runs, which reads the home screen and
 * the catalogs its apps are named from; failures propagate to
 * `errorComponent`.
 */
const Route = createFileRoute('/settings/apps/')({
  validateSearch: validateAppsListSearch,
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
