/**
 * What the home screen and the apps set up on the server make together:
 * the tiles Home shows, the apps Home offers to add to it once, the apps
 * settings lists as not on it, the home
 * screen a first run writes, and the home screen once apps that left the
 * server are taken off it. The server's list of clients is the only word on
 * which apps there are; the home screen only orders them.
 */

import { Array, Data, Option, Order } from 'effect'

import type { SetUpApp } from '../set-up-apps/set-up-app.ts'
import * as HomeScreen from './home-screen.ts'

/** One home-screen entry as its tile shows it. */
type HomeTile = Data.TaggedEnum<{
  /** A web page the Owner put on the home screen: a plain link. */
  BookmarkTile: { readonly bookmark: HomeScreen.Bookmark }
  /** An app set up on the server: it opens. */
  AppTile: { readonly app: HomeScreen.App; readonly setUpApp: SetUpApp }
}>
const HomeTile = Data.taggedEnum<HomeTile>()

/** The home-screen entry `homeTile` shows. */
const entryOfHomeTile: (homeTile: HomeTile) => HomeScreen.KnownEntry = HomeTile.$match({
  BookmarkTile: ({ bookmark }) => bookmark,
  AppTile: ({ app }) => app,
})

/** The app of `setUpApps` registered for `softwareId`, if it is set up. */
const findSetUpApp = (
  setUpApps: readonly SetUpApp[],
  softwareId: string
): Option.Option<SetUpApp> => Array.findFirst(setUpApps, (app) => app.softwareId === softwareId)

/**
 * The tiles Home shows of `homeScreen`, in its order: every bookmark, and
 * each app that is one of `setUpApps`. An app no longer set up shows no tile.
 */
const makeHomeTiles = (
  homeScreen: HomeScreen.Type,
  setUpApps: readonly SetUpApp[]
): readonly HomeTile[] =>
  Array.filterMap(HomeScreen.knownEntriesOf(homeScreen), (entry): Option.Option<HomeTile> =>
    entry.type === 'bookmark'
      ? Option.some(HomeTile.BookmarkTile({ bookmark: entry }))
      : findSetUpApp(setUpApps, entry.softwareId).pipe(
          Option.map((setUpApp) => HomeTile.AppTile({ app: entry, setUpApp }))
        )
  )

/** Names as a reader expects them sorted: by the reader's language, case and accents aside. */
const nameCollator = new Intl.Collator(undefined, { sensitivity: 'base' })

const bySetUpAppName: Order.Order<SetUpApp> = Order.mapInput(
  Order.make((self: string, that: string) => Order.number(nameCollator.compare(self, that), 0)),
  ({ name }) => name
)

/** The apps of `setUpApps` that `homeScreen` doesn't show, by name. */
const makeAppsNotOnHomeScreen = (
  homeScreen: HomeScreen.Type,
  setUpApps: readonly SetUpApp[]
): readonly SetUpApp[] =>
  Array.sort(
    Array.filter(setUpApps, ({ softwareId }) => !HomeScreen.showsApp(homeScreen, softwareId)),
    bySetUpAppName
  )

/**
 * The apps of `setUpApps` Home offers to add to `homeScreen`, in the order
 * the server lists them: those it doesn't show and the Owner hasn't kept off
 * it.
 */
const makeAppsOfferedForHomeScreen = (
  homeScreen: HomeScreen.Type,
  setUpApps: readonly SetUpApp[]
): readonly SetUpApp[] =>
  Array.filter(
    setUpApps,
    ({ softwareId }) =>
      !HomeScreen.showsApp(homeScreen, softwareId) && !HomeScreen.keepsOff(homeScreen, softwareId)
  )

/**
 * The home screen a first run writes: the apps the server's own catalog
 * lists (`serverCatalogSoftwareIds`, in its order) that are among
 * `setUpApps`. An app it lists that isn't set up is left off.
 */
const makeFirstHomeScreen = (
  serverCatalogSoftwareIds: readonly string[],
  setUpApps: readonly SetUpApp[]
): HomeScreen.Type =>
  HomeScreen.make(
    Array.filterMap(Array.dedupe(serverCatalogSoftwareIds), (softwareId) =>
      findSetUpApp(setUpApps, softwareId).pipe(Option.map(() => HomeScreen.makeApp(softwareId)))
    )
  )

/**
 * `homeScreen` without the apps that aren't among `setUpApps`, as the
 * server's list of clients answered it, everything else kept in place; the
 * very home screen given when every app on it is set up.
 */
const withoutAppsNotSetUp = (
  homeScreen: HomeScreen.Type,
  setUpApps: readonly SetUpApp[]
): HomeScreen.Type =>
  HomeScreen.withAppsKeptIf(homeScreen, (softwareId) =>
    Option.isSome(findSetUpApp(setUpApps, softwareId))
  )

export {
  entryOfHomeTile,
  findSetUpApp,
  HomeTile,
  makeAppsNotOnHomeScreen,
  makeAppsOfferedForHomeScreen,
  makeFirstHomeScreen,
  makeHomeTiles,
  withoutAppsNotSetUp,
}
