/**
 * The Owner's home screen: which apps and bookmarks it shows, in order.
 *
 * Namespace module (`import { HomeScreen } from '@wildflowerhealthio/apps-core-js'`):
 * `HomeScreen.Type` is the home screen, `HomeScreen.Entry` one of its
 * entries, and the functions here are the changes the launcher makes to it.
 * How it is written down is `home-screen-payload.ts`'s.
 *
 * Other launchers write this home screen too, newer ones among them (a PR
 * preview, a tab left open over an update), so what this build doesn't
 * understand is kept as it was read and written back unchanged, in its
 * place: an entry of a kind it doesn't know (`UnknownEntry`), and any
 * property it doesn't know, on an entry or on the home screen itself. The
 * one exception is `keptOff`: an item there that is no `softwareId` is
 * dropped, so a later write loses it.
 */

import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { CryptoRandom } from '@wildflowerhealthio/kitchen-sink/crypto-random'
import { Array, Effect, Option, Schema } from 'effect'

import { SoftwareId } from '../set-up-apps/set-up-app.ts'

/** Properties this build doesn't know, kept as they were read. */
const KeptProperties = Schema.Record({ key: Schema.String, value: Schema.Unknown })

/**
 * An app set up on the server, named by the `softwareId` its client was
 * registered for. Its name, logo and launch page are read from the server's
 * list of clients whenever it is shown (`SetUpApp`).
 */
const App = Schema.Struct(
  {
    type: Schema.Literal('app'),
    softwareId: SoftwareId,
  },
  KeptProperties
)
type App = typeof App.Type

/** A web page the Owner put on the home screen themselves, opened as a plain link. */
const Bookmark = Schema.Struct(
  {
    type: Schema.Literal('bookmark'),
    /** Minted by the launcher when the bookmark is made. */
    id: Schema.NonEmptyTrimmedString,
    name: Schema.NonEmptyTrimmedString,
    /** A line about the page: shown under the name in Settings, read after it on Home. */
    subtitle: Schema.optionalWith(Schema.NonEmptyTrimmedString, { as: 'Option' }),
    url: AppCatalog.HttpsUrl,
  },
  KeptProperties
)
type Bookmark = typeof Bookmark.Type

/** An entry this build understands: an app or a bookmark. */
const KnownEntry = Schema.Union(App, Bookmark)
type KnownEntry = typeof KnownEntry.Type

/**
 * An entry this build doesn't understand (a kind a newer launcher writes, or
 * one that doesn't read as its kind): its JSON as read, never shown, written
 * back as it was.
 */
interface UnknownEntry {
  readonly type: 'unknown-entry'
  readonly json: unknown
}

/** One entry of the home screen. */
type Entry = KnownEntry | UnknownEntry

/**
 * The home screen: its entries, in the order the tiles show; the apps kept
 * off it, each by its `softwareId`; and any property this build doesn't
 * know.
 */
interface HomeScreen {
  readonly entries: readonly Entry[]
  /**
   * The apps the Owner has kept off the home screen: offered once and
   * declined, or taken off it by hand. Home doesn't offer them again; they
   * stay listed in Settings, under "Not on your home screen". Adding one to
   * the home screen takes it off this list, and an app Home finds no longer
   * set up on the server leaves it, so setting it up again offers it again.
   * An app removed and set up again while no Home page read the server's
   * list in between stays kept off.
   */
  readonly keptOff: readonly string[]
  readonly [property: string]: unknown
}

/** The home screen of `entries`, in their order, with no app kept off it. */
const make = (entries: readonly Entry[]): HomeScreen => ({ entries, keptOff: [] })

/** `homeScreen` with `entries` in place of its own, keeping its other properties. */
const withEntries = (homeScreen: HomeScreen, entries: readonly Entry[]): HomeScreen => ({
  ...homeScreen,
  entries,
})

const isKnownEntry = (entry: Entry): entry is KnownEntry => entry.type !== 'unknown-entry'

const isApp = (entry: Entry): entry is App => entry.type === 'app'

/**
 * The key an entry is found by, one for each entry the home screen can hold:
 * an app's `softwareId`, a bookmark's minted id.
 */
const entryKeyOf = (entry: KnownEntry): string =>
  JSON.stringify(entry.type === 'app' ? [entry.type, entry.softwareId] : [entry.type, entry.id])

/** The entries the launcher understands, in order. */
const knownEntriesOf = (homeScreen: HomeScreen): readonly KnownEntry[] =>
  Array.filter(homeScreen.entries, isKnownEntry)

/** How many entries this build doesn't understand the home screen holds. */
const unknownEntryCountOf = (homeScreen: HomeScreen): number =>
  homeScreen.entries.length - knownEntriesOf(homeScreen).length

/** Whether `entry` is the one found by `entryKey`. */
const hasKey =
  (entryKey: string) =>
  (entry: Entry): boolean =>
    isKnownEntry(entry) && entryKeyOf(entry) === entryKey

/** The entry found by `entryKey`, if the home screen holds one. */
const findEntry = (homeScreen: HomeScreen, entryKey: string): Option.Option<KnownEntry> =>
  Array.findFirst(knownEntriesOf(homeScreen), (entry) => entryKeyOf(entry) === entryKey)

/** The home screen's entry for the app registered for `softwareId`. */
const makeApp = (softwareId: string): App => ({ type: 'app', softwareId })

/** The key of the app registered for `softwareId`. */
const appKeyOf = (softwareId: string): string => entryKeyOf(makeApp(softwareId))

/** The apps on the home screen, in order. */
const appsOf = (homeScreen: HomeScreen): readonly App[] => Array.filter(homeScreen.entries, isApp)

/** Whether the home screen shows the app registered for `softwareId`. */
const showsApp = (homeScreen: HomeScreen, softwareId: string): boolean =>
  Option.isSome(findEntry(homeScreen, appKeyOf(softwareId)))

/** Whether the Owner has kept the app registered for `softwareId` off the home screen. */
const keepsOff = (homeScreen: HomeScreen, softwareId: string): boolean =>
  Array.contains(homeScreen.keptOff, softwareId)

/**
 * The home screen with the app registered for `softwareId` at its end, and
 * no longer kept off it; the very home screen given when it shows that app
 * already.
 */
const withApp = (homeScreen: HomeScreen, softwareId: string): HomeScreen =>
  showsApp(homeScreen, softwareId)
    ? homeScreen
    : {
        ...withEntries(homeScreen, Array.append(homeScreen.entries, makeApp(softwareId))),
        keptOff: Array.filter(homeScreen.keptOff, (keptOff) => keptOff !== softwareId),
      }

/**
 * The home screen keeping the app registered for `softwareId` off it, as
 * when the Owner declines the offer to add it; the very home screen given
 * when it keeps that app off already, or shows it (an Add that landed
 * first wins).
 */
const withAppKeptOff = (homeScreen: HomeScreen, softwareId: string): HomeScreen =>
  keepsOff(homeScreen, softwareId) || showsApp(homeScreen, softwareId)
    ? homeScreen
    : { ...homeScreen, keptOff: Array.append(homeScreen.keptOff, softwareId) }

/**
 * The home screen without the entry found by `entryKey`, and, when that is
 * an app, keeping the app off it, so Home doesn't offer it again; unchanged
 * when it holds no such entry.
 */
const withoutEntry = (homeScreen: HomeScreen, entryKey: string): HomeScreen =>
  findEntry(homeScreen, entryKey).pipe(
    Option.map((removed) => {
      const without = withEntries(
        homeScreen,
        Array.filter(homeScreen.entries, (entry) => !hasKey(entryKey)(entry))
      )
      return removed.type === 'app' ? withAppKeptOff(without, removed.softwareId) : without
    }),
    Option.getOrElse(() => homeScreen)
  )

/**
 * The home screen with the entry `movedEntryKey` moved to where the entry
 * `toEntryKey` is, the entries between shifting by one, as a dragged tile
 * dropped on another lands. `None` when nothing would move: the two are one
 * entry, or either is not on the home screen.
 */
const withEntryMoved = (
  homeScreen: HomeScreen,
  { movedEntryKey, toEntryKey }: { readonly movedEntryKey: string; readonly toEntryKey: string }
): Option.Option<HomeScreen> =>
  Option.all([
    Array.findFirstIndex(homeScreen.entries, hasKey(movedEntryKey)),
    Array.findFirstIndex(homeScreen.entries, hasKey(toEntryKey)),
  ]).pipe(
    Option.filter(([from, to]) => from !== to),
    Option.flatMap(([from, to]) =>
      Array.get(homeScreen.entries, from).pipe(
        Option.flatMap((movedEntry) =>
          Array.insertAt(Array.remove(homeScreen.entries, from), to, movedEntry)
        )
      )
    ),
    Option.map((entries) => withEntries(homeScreen, entries))
  )

/**
 * The home screen without the apps, on it or kept off it, whose
 * `softwareId` `isKept` turns down, keeping everything else in place; the
 * very home screen given when it turns none down.
 */
const withAppsKeptIf = (
  homeScreen: HomeScreen,
  isKept: (softwareId: string) => boolean
): HomeScreen =>
  Array.every(appsOf(homeScreen), ({ softwareId }) => isKept(softwareId)) &&
  Array.every(homeScreen.keptOff, isKept)
    ? homeScreen
    : {
        ...withEntries(
          homeScreen,
          Array.filter(homeScreen.entries, (entry) => !isApp(entry) || isKept(entry.softwareId))
        ),
        keptOff: Array.filter(homeScreen.keptOff, isKept),
      }

/** What the Owner fills in for a bookmark. */
interface BookmarkFields {
  readonly name: string
  readonly subtitle: Option.Option<string>
  readonly url: string
}

/** A new bookmark of `fields`, with a freshly minted id. */
const makeBookmark = (fields: BookmarkFields): Effect.Effect<Bookmark, never, CryptoRandom> =>
  Effect.map(
    Effect.flatMap(CryptoRandom, ({ nextUuid }) => nextUuid),
    (id): Bookmark => ({ type: 'bookmark', id, ...fields })
  )

/** The home screen with `bookmark` at its end. */
const withBookmark = (homeScreen: HomeScreen, bookmark: Bookmark): HomeScreen =>
  withEntries(homeScreen, Array.append(homeScreen.entries, bookmark))

/**
 * The home screen with the bookmark found by `bookmarkKey` holding `fields`,
 * where it stood, keeping what else it holds; unchanged when it holds no
 * such bookmark.
 */
const withBookmarkEdited = (
  homeScreen: HomeScreen,
  bookmarkKey: string,
  fields: BookmarkFields
): HomeScreen =>
  withEntries(
    homeScreen,
    Array.map(homeScreen.entries, (entry) =>
      entry.type === 'bookmark' && hasKey(bookmarkKey)(entry) ? { ...entry, ...fields } : entry
    )
  )

export {
  App,
  appKeyOf,
  appsOf,
  Bookmark,
  entryKeyOf,
  findEntry,
  KeptProperties,
  keepsOff,
  KnownEntry,
  knownEntriesOf,
  make,
  makeApp,
  makeBookmark,
  showsApp,
  unknownEntryCountOf,
  withApp,
  withAppKeptOff,
  withAppsKeptIf,
  withBookmark,
  withBookmarkEdited,
  withEntryMoved,
  withoutEntry,
}
export type { BookmarkFields, Entry, HomeScreen as Type, UnknownEntry }
