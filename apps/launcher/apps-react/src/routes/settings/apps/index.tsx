// oxlint-disable import/max-dependencies -- the page composes the home screen, the apps set up and their notices
import { createFileRoute, Link } from '@tanstack/react-router'
import {
  HomeScreen,
  HomeScreenText,
  type HomeTile,
  launchPageHostOf,
  makeAppsNotOnHomeScreen,
  makeHomeTiles,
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
import { AppIcon } from '../../../set-up-apps/app-icon.tsx'
import {
  readSetUpAppsUnlessServerNeedsUpdate,
  type SetUpAppsOnPage,
  setUpAppsOf,
  useSetUpAppsReading,
} from '../../../set-up-apps/set-up-apps-query.ts'
import { SetUpAppsUnreadNotice } from '../../../set-up-apps/set-up-apps-unread-notice.tsx'
import { AppCatalogNote } from './-app-catalog-note.tsx'
import { AppsNotOnHomeScreen } from './-apps-not-on-home-screen.tsx'
import { ResetHomeScreen } from './-reset-home-screen.tsx'
import { RestorableApps } from './-restorable-apps.tsx'

/** The row of one home-screen tile: a bookmark links to its page; an app shows its name and where it comes from. */
const rowOfHomeTile = (homeTile: HomeTile): ItemListItem =>
  homeTile._tag === 'BookmarkTile'
    ? {
        id: HomeScreen.entryKeyOf(homeTile.bookmark),
        title: homeTile.bookmark.name,
        subtitle: Option.getOrElse(
          homeTile.bookmark.subtitle,
          () => new URL(homeTile.bookmark.url).host
        ),
        href: `/settings/apps/${homeTile.bookmark.id}`,
      }
    : {
        id: HomeScreen.entryKeyOf(homeTile.app),
        leading: <AppIcon logo={homeTile.setUpApp.logo} name={homeTile.setUpApp.name} />,
        title: homeTile.setUpApp.name,
        subtitle: launchPageHostOf(homeTile.setUpApp),
      }

/** What a reader can do on this page to the home screen. */
interface HomeScreenEdits {
  /** Puts the app registered for `softwareId` at the end of the home screen. */
  readonly addToHomeScreen: (softwareId: string) => void
  /** Puts the home screen back to the one a first run writes, failing when it wasn't. */
  readonly resetHomeScreen: () => Promise<unknown>
  /** Why the last reset was not saved, until the next change or reset. */
  readonly resetFailure: Option.Option<HomeScreenSaveFailure>
  /** Clears {@link resetFailure}, as when the reset is asked for again. */
  readonly dismissResetFailure: () => void
  /** Whether a change to the home screen is being saved. */
  readonly isSaving: boolean
  /** Why the last change was not saved, until the next one. */
  readonly saveFailure: Option.Option<HomeScreenSaveFailure>
}

/**
 * The home screen's entries, in its order, how many this build doesn't
 * show, and the apps set up on the server that it doesn't show, each with a
 * way to add it, then a way to reset it.
 */
const HomeScreenEntries = ({
  homeScreen,
  setUpAppsOnPage,
  homeScreenEdits,
  focusesEntries,
}: {
  readonly homeScreen: HomeScreen.Type
  readonly setUpAppsOnPage: SetUpAppsOnPage
  readonly homeScreenEdits: HomeScreenEdits
  readonly focusesEntries: boolean
}): JSX.Element => {
  const setUpApps = setUpAppsOf(setUpAppsOnPage.reading)
  // With nothing listed, the home screen is said to be empty only when it
  // is: one holding apps the unread list can't name says nothing more than
  // the notice.
  const isEmpty =
    Option.isSome(setUpApps) ||
    !Array.some(HomeScreen.knownEntriesOf(homeScreen), ({ type }) => type === 'app')
  // While the apps set up are unread, nothing names an app: only bookmarks
  // are listed, and no app is offered.
  const homeTiles = makeHomeTiles(
    homeScreen,
    Option.getOrElse(setUpApps, () => [])
  )
  // Coming back from a bookmark's page, focus lands where its row was, not at
  // the top of the page.
  const entriesHeadingRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (focusesEntries) entriesHeadingRef.current?.focus()
  }, [focusesEntries])
  // An app added to the home screen leaves this list for the one above: focus
  // follows it there, to that list's heading, after the next render, the
  // one the click's change causes (the row shown in its new list at once,
  // the save begun). A reset sends it there too, once the reset is stored.
  const focusesEntriesNext = useRef(false)
  useEffect(() => {
    if (!focusesEntriesNext.current) return
    focusesEntriesNext.current = false
    entriesHeadingRef.current?.focus()
  })
  const emptyHomeScreenNote = isEmpty ? (
    <p className="text-body-2">
      <span ref={entriesHeadingRef} tabIndex={-1}>
        Nothing is on your home screen.
      </span>
    </p>
  ) : null
  return (
    <>
      <HomeScreenSaveNotice saveFailure={homeScreenEdits.saveFailure} />
      <SetUpAppsUnreadNotice {...setUpAppsOnPage} />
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
        emptyHomeScreenNote
      )}
      <UnknownEntriesNote homeScreen={homeScreen} />
      {setUpApps.pipe(
        Option.map((readSetUpApps) => (
          <AppsNotOnHomeScreen
            key="not-on-home-screen"
            appsNotOnHomeScreen={makeAppsNotOnHomeScreen(homeScreen, readSetUpApps)}
            isSaving={homeScreenEdits.isSaving}
            addToHomeScreen={({ softwareId }) => {
              focusesEntriesNext.current = true
              homeScreenEdits.addToHomeScreen(softwareId)
            }}
          />
        )),
        Option.getOrNull
      )}
      {setUpApps.pipe(
        Option.map((readSetUpApps) => (
          <RestorableApps
            key="restorable"
            setUpApps={readSetUpApps}
            addToHomeScreen={(softwareId) => {
              focusesEntriesNext.current = true
              homeScreenEdits.addToHomeScreen(softwareId)
            }}
          />
        )),
        Option.getOrNull
      )}
      <ResetHomeScreen
        resetHomeScreen={async () => {
          await homeScreenEdits.resetHomeScreen()
          focusesEntriesNext.current = true
        }}
        resetFailure={homeScreenEdits.resetFailure}
        dismissResetFailure={homeScreenEdits.dismissResetFailure}
        hiddenEntryCount={HomeScreen.unknownEntryCountOf(homeScreen)}
        isSaving={homeScreenEdits.isSaving}
      />
    </>
  )
}

interface AppsListBodyProps {
  readonly storedHomeScreen: Option.Option<StoredHomeScreen>
  /** The apps set up on the server, as far as the page has read them, and a way to read them again. */
  readonly setUpAppsOnPage: SetUpAppsOnPage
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
 * screen doesn't show, each with Add to home screen, then the apps the
 * server came with that aren't set up now, each with Restore, then Reset home
 * screen. An app's name and address are its client's, so its row links
 * nowhere. The header's "+" adds a bookmark; arranging the home screen is
 * Home's edit mode. Presentational + prop-driven so it renders in tests
 * without the route loader.
 */
const AppsListBody = ({
  storedHomeScreen,
  setUpAppsOnPage,
  homeScreenEdits,
  serverHasWhatTheLauncherNeeds,
  focusesEntries = false,
}: AppsListBodyProps): JSX.Element => {
  const serverNeedsUpdate = Option.contains(serverHasWhatTheLauncherNeeds, false)
  const shownHomeScreen = storedHomeScreen.pipe(
    Option.flatMap(({ text }) =>
      HomeScreenText.$is('Readable')(text) ? Option.some(text.homeScreen) : Option.none()
    )
  )
  // Only a home screen listed with a bookmark on it has a bookmark to tap.
  const listsABookmark = Option.exists(shownHomeScreen, (homeScreen) =>
    Array.some(HomeScreen.knownEntriesOf(homeScreen), ({ type }) => type === 'bookmark')
  )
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
        {listsABookmark && !serverNeedsUpdate
          ? 'The apps and bookmarks on your home screen, and the apps set up on your server that aren’t on it. Tap a bookmark to edit it.'
          : 'The apps and bookmarks on your home screen, and the apps set up on your server that aren’t on it.'}
      </p>
      {serverNeedsUpdate ? (
        <ServerNeedsUpdate />
      ) : (
        <>
          <AppCatalogNote setUpApps={setUpAppsOf(setUpAppsOnPage.reading)} />
          <HomeScreenUnchangeableNotice storedHomeScreen={storedHomeScreen} />
          {shownHomeScreen.pipe(
            Option.map((homeScreen) => (
              <HomeScreenEntries
                key="entries"
                homeScreen={homeScreen}
                setUpAppsOnPage={setUpAppsOnPage}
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

const AppsListScreen = (): JSX.Element => {
  const { data: storedHomeScreen } = useStoredHomeScreen()
  const setUpAppsOnPage = useSetUpAppsReading()
  const {
    changeHomeScreen,
    resetHomeScreen,
    resetFailure,
    dismissResetFailure,
    isSaving,
    saveFailure,
  } = useHomeScreenChanges()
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
 * starts reading the apps set up on the server. A home screen that can't be read propagates
 * to `errorComponent`; apps that can't be read are said so on the page.
 */
const Route = createFileRoute('/settings/apps/')({
  validateSearch: validateAppsListSearch,
  loader: ({ context }) => {
    void readSetUpAppsUnlessServerNeedsUpdate(context.queryClient, context.runAuthed)
    return context.queryClient.query({
      ...homeScreenQueryOptions(context.runAuthed),
      staleTime: 'static',
    })
  },
  component: AppsListScreen,
  errorComponent: ({ error }) => <AsyncErrorView error={error} title="Apps" />,
})

export { AppsListBody, Route }
