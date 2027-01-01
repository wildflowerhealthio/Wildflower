import { createFileRoute, Link } from '@tanstack/react-router'
import {
  findSetUpApp,
  HomeScreen,
  HomeScreenText,
  HomeTile,
  launchPageHostOf,
  makeAppsNotOnHomeScreen,
  makeHomeTiles,
  SERVER_CATALOG_SOFTWARE_IDS,
  type SetUpApp,
  type StoredHomeScreen,
} from '@wildflowerhealthio/apps-core-js'
import {
  AsyncErrorView,
  ItemList,
  PageHeader,
  type ItemListItem,
} from '@wildflowerhealthio/react-tundraish'
import { Array, Option } from 'effect'
import { type JSX, useEffect, useRef } from 'react'

import {
  type HomeScreenSaveFailure,
  useHomeScreenChanges,
} from '../../../home-screen/home-screen-changes.ts'
import {
  homeScreenCanBeChanged,
  homeScreenQueryOptions,
  useStoredHomeScreen,
} from '../../../home-screen/home-screen-query.ts'
import {
  HomeScreenSaveNotice,
  HomeScreenUnchangeableNotice,
} from '../../../home-screen/home-screen-save-notice.tsx'
import { ServerNeedsUpdate } from '../../../home-screen/server-needs-update.tsx'
import { UnknownEntriesNote } from '../../../home-screen/unknown-entries-note.tsx'
import { useServerHasWhatTheLauncherNeeds } from '../../../server-support-query.ts'
import { readSetUpAppsUnlessServerNeedsUpdate } from '../../../set-up-apps/set-up-apps-query.ts'
import { WithSetUpApps } from '../../../set-up-apps/with-set-up-apps.tsx'

/** The row of one home-screen tile: a bookmark links to its page; an app shows its name and where it comes from. */
const rowOfHomeTile: (homeTile: HomeTile) => ItemListItem = HomeTile.$match({
  BookmarkTile: ({ bookmark }) => ({
    id: HomeScreen.entryKeyOf(bookmark),
    title: bookmark.name,
    subtitle: Option.getOrElse(bookmark.subtitle, () => new URL(bookmark.url).host),
    href: `/settings/apps/${bookmark.id}`,
  }),
  AppTile: ({ app, setUpApp }) => ({
    id: HomeScreen.entryKeyOf(app),
    title: setUpApp.name,
    subtitle: launchPageHostOf(setUpApp),
  }),
})

/** What a reader can do on this page to the home screen. */
interface HomeScreenEdits {
  /** Puts the app registered for `softwareId` at the end of the home screen. */
  readonly addToHomeScreen: (softwareId: string) => void
  /** Whether a change to the home screen is being saved. */
  readonly isSaving: boolean
  /** Why the last change was not saved, until the next one. */
  readonly saveFailure: Option.Option<HomeScreenSaveFailure>
}

/**
 * The home screen's entries, in its order, how many this build doesn't
 * show, and the apps set up on the server that it doesn't show, each with a
 * way to add it.
 */
const HomeScreenEntries = ({
  homeScreen,
  setUpApps,
  homeScreenEdits,
  focusesEntries,
}: {
  readonly homeScreen: HomeScreen.Type
  readonly setUpApps: readonly SetUpApp[]
  readonly homeScreenEdits: HomeScreenEdits
  readonly focusesEntries: boolean
}): JSX.Element => {
  const homeTiles = makeHomeTiles(homeScreen, setUpApps)
  const appsNotOnHomeScreen = makeAppsNotOnHomeScreen(homeScreen, setUpApps)
  // Coming back from a bookmark's page, focus lands where its row was, not at
  // the top of the page.
  const entriesHeadingRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (focusesEntries) entriesHeadingRef.current?.focus()
  }, [focusesEntries])
  // An app added to the home screen leaves this list for the one above: focus
  // follows it there, to that list's heading, on the render that moved it.
  const focusAfterAdding = useRef(false)
  useEffect(() => {
    if (!focusAfterAdding.current) return
    focusAfterAdding.current = false
    entriesHeadingRef.current?.focus()
  })
  return (
    <>
      <HomeScreenSaveNotice saveFailure={homeScreenEdits.saveFailure} />
      {Array.isNonEmptyReadonlyArray(homeTiles) ? (
        <ItemList
          title={
            <span ref={entriesHeadingRef} tabIndex={-1}>
              On your home screen
            </span>
          }
          maxLines={2}
          items={Array.map(homeTiles, rowOfHomeTile)}
        />
      ) : (
        <p className="text-body-2">
          <span ref={entriesHeadingRef} tabIndex={-1}>
            Nothing is on your home screen.
          </span>
        </p>
      )}
      <UnknownEntriesNote homeScreen={homeScreen} />
      <ItemList
        title="Not on your home screen"
        items={Array.map(appsNotOnHomeScreen, (setUpApp): ItemListItem => ({
          id: HomeScreen.appKeyOf(setUpApp.softwareId),
          title: setUpApp.name,
          subtitle: launchPageHostOf(setUpApp),
          actions: (
            <button
              type="button"
              className="button-3 outline"
              aria-label={`Add ${setUpApp.name} to home screen`}
              disabled={homeScreenEdits.isSaving}
              onClick={() => {
                focusAfterAdding.current = true
                homeScreenEdits.addToHomeScreen(setUpApp.softwareId)
              }}
            >
              Add to home screen
            </button>
          ),
        }))}
      />
    </>
  )
}

/**
 * Where apps are added to the server: the App Catalog, opened like any app
 * when it is set up, through Home's launch route.
 */
const AppCatalogNote = ({ setUpApps }: { readonly setUpApps: readonly SetUpApp[] }): JSX.Element =>
  findSetUpApp(setUpApps, SERVER_CATALOG_SOFTWARE_IDS.appCatalog).pipe(
    Option.map(({ softwareId }) => (
      <>
        <p key="note" className="text-body-3">
          Apps are added to your server, and removed, in the App Catalog.
        </p>
        <Link
          key="open"
          to="/home/launch/$id"
          params={{ id: HomeScreen.appKeyOf(softwareId) }}
          className="button-2 outline"
          rel="nofollow noreferrer"
        >
          Open the App Catalog
        </Link>
      </>
    )),
    Option.getOrElse(() => (
      <p className="text-body-3">Apps are added to your server in the App Catalog.</p>
    ))
  )

interface AppsListBodyProps {
  readonly storedHomeScreen: Option.Option<StoredHomeScreen>
  /** The apps set up on the server, as its list of clients last answered. */
  readonly setUpApps: readonly SetUpApp[]
  readonly homeScreenEdits: HomeScreenEdits
  /** Whether the server advertises everything the launcher needs, once known. */
  readonly serverHasWhatTheLauncherNeeds: Option.Option<boolean>
  /** Whether focus goes to the home screen's entries, as on coming back from a bookmark. */
  readonly focusesEntries?: boolean
}

/**
 * The apps settings landing: where apps are added to the server (the App
 * Catalog), then the home screen's entries in its order, each bookmark
 * linking to its page, then the apps set up on the server that the home
 * screen doesn't show, each with Add to home screen. An app's name and
 * address are its client's, so its row links nowhere. The header's "+" adds
 * a bookmark; arranging the home screen is Home's edit mode. Presentational
 * + prop-driven so it renders in tests without the route loader.
 */
const AppsListBody = ({
  storedHomeScreen,
  setUpApps,
  homeScreenEdits,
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
        The apps and bookmarks on your home screen, and the apps set up on your server that aren’t
        on it. Tap a bookmark to edit it.
      </p>
      {serverNeedsUpdate ? (
        <ServerNeedsUpdate />
      ) : (
        <>
          <AppCatalogNote setUpApps={setUpApps} />
          <HomeScreenUnchangeableNotice storedHomeScreen={storedHomeScreen} />
          {storedHomeScreen.pipe(
            Option.flatMap(({ text }) =>
              HomeScreenText.$is('Readable')(text) ? Option.some(text.homeScreen) : Option.none()
            ),
            Option.map((homeScreen) => (
              <HomeScreenEntries
                key="entries"
                homeScreen={homeScreen}
                setUpApps={setUpApps}
                homeScreenEdits={homeScreenEdits}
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

const AppsListScreen = (): JSX.Element => (
  <WithSetUpApps render={(setUpApps) => <AppsListOf setUpApps={setUpApps} />} />
)

/** {@link AppsListScreen} with the apps set up on the server: none when it needs an update. */
const AppsListOf = ({ setUpApps }: { readonly setUpApps: readonly SetUpApp[] }): JSX.Element => {
  const { data: storedHomeScreen } = useStoredHomeScreen()
  const { changeHomeScreen, isSaving, saveFailure } = useHomeScreenChanges()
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
      setUpApps={setUpApps}
      homeScreenEdits={{
        addToHomeScreen: (softwareId) => {
          changeHomeScreen((homeScreen) => HomeScreen.withApp(homeScreen, softwareId))
        },
        isSaving,
        saveFailure,
      }}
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
 * the apps set up on the server; failures propagate to `errorComponent`.
 */
const Route = createFileRoute('/settings/apps/')({
  validateSearch: validateAppsListSearch,
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.query({
        ...homeScreenQueryOptions(context.runAuthed),
        staleTime: 'static',
      }),
      readSetUpAppsUnlessServerNeedsUpdate(context.queryClient, context.runAuthed),
    ]),
  component: AppsListScreen,
  errorComponent: ({ error }) => <AsyncErrorView error={error} title="Apps" />,
})

export { AppsListBody, Route }
