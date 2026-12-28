/**
 * The Owner's home screen: which apps and bookmarks it shows, in order.
 *
 * Namespace module (`import { HomeScreen } from '@wildflowerhealthio/apps-core-js'`):
 * `HomeScreen.Type` is the home screen, `HomeScreen.Entry` one of its
 * entries, a `HomeScreen.CatalogApp` or a `HomeScreen.Bookmark`, and the
 * functions here are the changes the launcher makes to it. How it is written
 * down is `home-screen-payload.ts`'s.
 */

import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { CryptoRandom } from '@wildflowerhealthio/kitchen-sink/crypto-random'
import { Array, Effect, Option, Schema } from 'effect'

/**
 * An app of a HALO catalog, named by the catalog and the app's `id` in it.
 * Nothing else about the app is kept: its name, icon, launch URL and client
 * id are read from the catalog whenever it is shown.
 */
const CatalogApp = Schema.Struct({
  type: Schema.Literal('catalog-app'),
  /** The catalog's base URL, slash-terminated, as the launcher reads it (`CatalogSource.baseUrl`). */
  catalog: AppCatalog.HttpsUrl,
  /** The app's `id` in that catalog. */
  id: Schema.NonEmptyTrimmedString,
})
type CatalogApp = typeof CatalogApp.Type

/** A web page the Owner put on the home screen themselves, opened as a plain link. */
const Bookmark = Schema.Struct({
  type: Schema.Literal('bookmark'),
  /** Minted by the launcher when the bookmark is made, so it can be moved and removed. */
  id: Schema.NonEmptyTrimmedString,
  name: Schema.NonEmptyTrimmedString,
  /** A line shown under the name. */
  subtitle: Schema.optionalWith(Schema.NonEmptyTrimmedString, { as: 'Option' }),
  url: AppCatalog.HttpsUrl,
})
type Bookmark = typeof Bookmark.Type

/** One entry of the home screen. */
const Entry = Schema.Union(CatalogApp, Bookmark)
type Entry = typeof Entry.Type

/**
 * The id an entry is found by on this home screen: a catalog app's `id` in
 * its catalog, a bookmark's minted id.
 */
const entryIdOf = (entry: Entry): string => entry.id

const isCatalogApp = Schema.is(CatalogApp)

/** Whether `entry` is the app `app` of the catalog at `catalogBaseUrl`. */
const isEntryOf =
  ({ catalog, id }: Pick<CatalogApp, 'catalog' | 'id'>) =>
  (entry: Entry): boolean =>
    isCatalogApp(entry) && entry.catalog === catalog && entry.id === id

/** The entries of a home screen, in order, each found by its own id. */
const Entries = Schema.Array(Entry).pipe(
  Schema.filter((entries) =>
    Array.dedupe(Array.map(entries, entryIdOf)).length === entries.length
      ? true
      : 'two entries of the home screen share an id'
  )
)

/** The home screen: its entries, in the order the tiles show. */
const HomeScreenSchema = Schema.Struct({ entries: Entries })
type HomeScreen = typeof HomeScreenSchema.Type

/** The home screen of `entries`, in their order. */
const make = (entries: readonly Entry[]): HomeScreen => ({ entries })

/** The entry found by `entryId`, if the home screen holds one. */
const entryById = (homeScreen: HomeScreen, entryId: string): Option.Option<Entry> =>
  Array.findFirst(homeScreen.entries, (entry) => entryIdOf(entry) === entryId)

/** Whether the home screen shows the catalog app `catalogApp`. */
const showsCatalogApp = (
  homeScreen: HomeScreen,
  catalogApp: Pick<CatalogApp, 'catalog' | 'id'>
): boolean => Array.some(homeScreen.entries, isEntryOf(catalogApp))

/** The home screen with the catalog app `catalogApp` at its end, unless it shows it already. */
const withCatalogApp = (
  homeScreen: HomeScreen,
  catalogApp: Pick<CatalogApp, 'catalog' | 'id'>
): HomeScreen =>
  showsCatalogApp(homeScreen, catalogApp)
    ? homeScreen
    : make(Array.append(homeScreen.entries, { type: 'catalog-app', ...catalogApp }))

/** The home screen without the catalog app `catalogApp`. */
const withoutCatalogApp = (
  homeScreen: HomeScreen,
  catalogApp: Pick<CatalogApp, 'catalog' | 'id'>
): HomeScreen => make(Array.filter(homeScreen.entries, (entry) => !isEntryOf(catalogApp)(entry)))

/** The home screen without the entry found by `entryId`. */
const withoutEntry = (homeScreen: HomeScreen, entryId: string): HomeScreen =>
  make(Array.filter(homeScreen.entries, (entry) => entryIdOf(entry) !== entryId))

/**
 * The home screen with the entry `movedEntryId` moved to where the entry
 * `toEntryId` is, the entries between shifting by one, as a dragged tile
 * dropped on another lands. `None` when nothing would move: the two are one
 * entry, or either is not on the home screen.
 */
const withEntryMoved = (
  homeScreen: HomeScreen,
  { movedEntryId, toEntryId }: { readonly movedEntryId: string; readonly toEntryId: string }
): Option.Option<HomeScreen> => {
  const indexOfEntry = (entryId: string): Option.Option<number> =>
    Array.findFirstIndex(homeScreen.entries, (entry) => entryIdOf(entry) === entryId)
  return Option.all([indexOfEntry(movedEntryId), indexOfEntry(toEntryId)]).pipe(
    Option.filter(([from, to]) => from !== to),
    Option.flatMap(([from, to]) =>
      Array.get(homeScreen.entries, from).pipe(
        Option.flatMap((movedEntry) =>
          Array.insertAt(Array.remove(homeScreen.entries, from), to, movedEntry)
        )
      )
    ),
    Option.map(make)
  )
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
  make(Array.append(homeScreen.entries, bookmark))

/**
 * The home screen with the bookmark found by `bookmarkId` holding `fields`,
 * where it stood; unchanged when it holds no such bookmark.
 */
const withBookmarkEdited = (
  homeScreen: HomeScreen,
  bookmarkId: string,
  fields: BookmarkFields
): HomeScreen =>
  make(
    Array.map(homeScreen.entries, (entry) =>
      entry.type === 'bookmark' && entry.id === bookmarkId ? { ...entry, ...fields } : entry
    )
  )

export {
  Bookmark,
  CatalogApp,
  Entry,
  entryById,
  entryIdOf,
  HomeScreenSchema as Schema,
  make,
  makeBookmark,
  showsCatalogApp,
  withBookmark,
  withBookmarkEdited,
  withCatalogApp,
  withEntryMoved,
  withoutCatalogApp,
  withoutEntry,
}
export type { BookmarkFields, HomeScreen as Type }
