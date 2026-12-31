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
 * property it doesn't know, on an entry or on the home screen itself.
 */

import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { CryptoRandom } from '@wildflowerhealthio/kitchen-sink/crypto-random'
import { Array, Effect, Option, Schema } from 'effect'

/** Properties this build doesn't know, kept as they were read. */
const KeptProperties = Schema.Record({ key: Schema.String, value: Schema.Unknown })

/**
 * An app of a HALO catalog, named by the catalog and the app's `id` in it.
 * Its name, icon, launch URL and client id are read from the catalog
 * whenever it is shown; `name` is only a last-known copy, for when no
 * catalog lists it any more.
 */
const CatalogApp = Schema.Struct(
  {
    type: Schema.Literal('catalog-app'),
    /** The catalog's base URL, slash-terminated, as the launcher reads it (`CatalogSource.baseUrl`). */
    catalog: AppCatalog.HttpsUrl,
    /** The app's `id` in that catalog. */
    id: Schema.NonEmptyTrimmedString,
    /**
     * The app's name as its catalog last listed it when the home screen was
     * written: shown only for an app no catalog lists any more.
     */
    name: Schema.optionalWith(Schema.NonEmptyTrimmedString, { as: 'Option' }),
  },
  KeptProperties
)
type CatalogApp = typeof CatalogApp.Type

/** A web page the Owner put on the home screen themselves, opened as a plain link. */
const Bookmark = Schema.Struct(
  {
    type: Schema.Literal('bookmark'),
    /** Minted by the launcher when the bookmark is made. */
    id: Schema.NonEmptyTrimmedString,
    name: Schema.NonEmptyTrimmedString,
    /** A line shown under the name. */
    subtitle: Schema.optionalWith(Schema.NonEmptyTrimmedString, { as: 'Option' }),
    url: AppCatalog.HttpsUrl,
  },
  KeptProperties
)
type Bookmark = typeof Bookmark.Type

/** An entry this build understands: a catalog app or a bookmark. */
const KnownEntry = Schema.Union(CatalogApp, Bookmark)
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

/** The home screen: its entries, in the order the tiles show, and any property this build doesn't know. */
interface HomeScreen {
  readonly entries: readonly Entry[]
  readonly [property: string]: unknown
}

/** The home screen of `entries`, in their order. */
const make = (entries: readonly Entry[]): HomeScreen => ({ entries })

/** `homeScreen` with `entries` in place of its own, keeping its other properties. */
const withEntries = (homeScreen: HomeScreen, entries: readonly Entry[]): HomeScreen => ({
  ...homeScreen,
  entries,
})

const isKnownEntry = (entry: Entry): entry is KnownEntry => entry.type !== 'unknown-entry'

const isCatalogApp = (entry: Entry): entry is CatalogApp => entry.type === 'catalog-app'

/**
 * The key an entry is found by, one for each entry the home screen can hold:
 * a catalog app's catalog and `id` together (two catalogs may each list an
 * app with one `id`), a bookmark's minted id.
 */
const entryKeyOf = (entry: KnownEntry): string =>
  JSON.stringify(
    entry.type === 'catalog-app' ? [entry.type, entry.catalog, entry.id] : [entry.type, entry.id]
  )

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

/** What names a catalog app: its catalog and its `id` there. */
type CatalogAppName = Pick<CatalogApp, 'catalog' | 'id'>

/** The home screen's entry for the catalog app `catalogApp`, its name `name` as last listed. */
const makeCatalogApp = (catalogApp: CatalogAppName, name: Option.Option<string>): CatalogApp => ({
  type: 'catalog-app',
  catalog: catalogApp.catalog,
  id: catalogApp.id,
  name,
})

/** The key of the catalog app `catalogApp`. */
const catalogAppKeyOf = (catalogApp: CatalogAppName): string =>
  entryKeyOf(makeCatalogApp(catalogApp, Option.none()))

/** Whether the home screen shows the catalog app `catalogApp`. */
const showsCatalogApp = (homeScreen: HomeScreen, catalogApp: CatalogAppName): boolean =>
  Option.isSome(findEntry(homeScreen, catalogAppKeyOf(catalogApp)))

/** The home screen with `catalogApp` at its end, unless it shows that app already. */
const withCatalogApp = (homeScreen: HomeScreen, catalogApp: CatalogApp): HomeScreen =>
  showsCatalogApp(homeScreen, catalogApp)
    ? homeScreen
    : withEntries(homeScreen, Array.append(homeScreen.entries, catalogApp))

/** The home screen without the entry found by `entryKey`; unchanged when it holds none. */
const withoutEntry = (homeScreen: HomeScreen, entryKey: string): HomeScreen =>
  Array.some(homeScreen.entries, hasKey(entryKey))
    ? withEntries(
        homeScreen,
        Array.filter(homeScreen.entries, (entry) => !hasKey(entryKey)(entry))
      )
    : homeScreen

/** The home screen without the catalog app `catalogApp`. */
const withoutCatalogApp = (homeScreen: HomeScreen, catalogApp: CatalogAppName): HomeScreen =>
  withoutEntry(homeScreen, catalogAppKeyOf(catalogApp))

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
 * The home screen with each catalog app's last-known name as `nameOf` gives
 * it now; an app `nameOf` names nothing for keeps the name it had.
 */
const withCatalogAppNames = (
  homeScreen: HomeScreen,
  nameOf: (catalogApp: CatalogApp) => Option.Option<string>
): HomeScreen =>
  withEntries(
    homeScreen,
    Array.map(homeScreen.entries, (entry) =>
      isCatalogApp(entry)
        ? { ...entry, name: Option.orElse(nameOf(entry), () => entry.name) }
        : entry
    )
  )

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
  Bookmark,
  CatalogApp,
  catalogAppKeyOf,
  entryKeyOf,
  findEntry,
  KeptProperties,
  KnownEntry,
  knownEntriesOf,
  make,
  makeBookmark,
  makeCatalogApp,
  showsCatalogApp,
  unknownEntryCountOf,
  withBookmark,
  withBookmarkEdited,
  withCatalogApp,
  withCatalogAppNames,
  withEntryMoved,
  withoutCatalogApp,
  withoutEntry,
}
export type { BookmarkFields, CatalogAppName, Entry, HomeScreen as Type, UnknownEntry }
