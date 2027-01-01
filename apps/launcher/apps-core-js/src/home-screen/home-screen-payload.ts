/**
 * How the home screen is written down: JSON text, kept in the home-screen
 * resource's one extension (`home-screen-resource.ts`).
 *
 * The JSON is versioned, `{ "version": 2, "entries": [...], "keptOff": [...] }`
 * (`keptOff` the `softwareId`s of the apps kept off the home screen, written
 * only when it holds one), so a newer
 * launcher can change its shape. Reading it:
 *
 * - at this build's version, each entry is read on its own: one this build
 *   doesn't understand is kept as read (`HomeScreen.UnknownEntry`), as is any
 *   property it doesn't know, and every write puts them back in place;
 * - at a later version, the text is the newer launcher's: this build reads
 *   none of it and writes nothing over it;
 * - at an earlier version, the text is an older launcher's: this build shows
 *   none of it, and offers to start a new home screen, keeping its bookmarks;
 * - text that isn't this shape at all is damaged.
 */

import { Array, Data, Either, Option, ParseResult, Schema } from 'effect'

import { SoftwareId } from '../set-up-apps/set-up-app.ts'
import * as HomeScreen from './home-screen.ts'

/** The version of the JSON this launcher writes, and the latest it reads. */
const HOME_SCREEN_PAYLOAD_VERSION = 2

const decodeKnownEntry = Schema.decodeUnknownEither(HomeScreen.KnownEntry)
const encodeKnownEntry = Schema.encodeSync(HomeScreen.KnownEntry)

/**
 * `jsonEntries` read each on its own: as an entry this build understands,
 * or else kept as read. An entry found by the key of one before it is kept
 * as read too, so each key names one entry.
 */
const entriesOf = (jsonEntries: readonly unknown[]): readonly HomeScreen.Entry[] => {
  const keysSoFar = new Set<string>()
  return Array.map(jsonEntries, (json): HomeScreen.Entry =>
    Either.getRight(decodeKnownEntry(json)).pipe(
      Option.filter((entry) => !keysSoFar.has(HomeScreen.entryKeyOf(entry))),
      Option.map((entry): HomeScreen.Entry => {
        keysSoFar.add(HomeScreen.entryKeyOf(entry))
        return entry
      }),
      Option.getOrElse((): HomeScreen.Entry => ({ type: 'unknown-entry', json }))
    )
  )
}

/** `entry` as JSON: one this build doesn't understand, as it was read. */
const jsonOfEntry = (entry: HomeScreen.Entry): unknown =>
  entry.type === 'unknown-entry' ? entry.json : encodeKnownEntry(entry)

/** The JSON's version, read first: a later one's shape is the newer launcher's own. */
const VersionJson = Schema.parseJson(
  Schema.Struct({ version: Schema.Number }, HomeScreen.KeptProperties)
)

/**
 * The JSON at this build's version: its entries unread, the apps kept off
 * it (none when missing), and any other property, kept.
 */
const PayloadJson = Schema.parseJson(
  Schema.Struct(
    {
      version: Schema.Number,
      entries: Schema.Array(Schema.Unknown),
      keptOff: Schema.optionalWith(Schema.Unknown, { as: 'Option' }),
    },
    HomeScreen.KeptProperties
  )
)

/** What a home screen's text holds, as this build reads it. */
type HomeScreenText = Data.TaggedEnum<{
  /** Text of this build's version: the home screen it holds. */
  Readable: { readonly homeScreen: HomeScreen.Type }
  /** Text a later version wrote: this build reads none of it and writes nothing over it. */
  FromNewerLauncher: { readonly version: number }
  /**
   * Text an earlier version wrote: this build shows none of it, and keeps
   * only its bookmarks, whose shape is unchanged, for a new start.
   */
  FromOlderLauncher: {
    readonly version: number
    readonly bookmarks: readonly HomeScreen.Bookmark[]
  }
  /** Text that isn't a home screen at all, and why. */
  Damaged: { readonly reason: string }
}>
const HomeScreenText = Data.taggedEnum<HomeScreenText>()

/** The JSON at an earlier version, read only for its entries, each on its own. */
const OlderPayloadJson = Schema.parseJson(Schema.Struct({ entries: Schema.Array(Schema.Unknown) }))
const decodeOlderPayloadJson = Schema.decodeUnknownOption(OlderPayloadJson)
const decodeBookmark = Schema.decodeUnknownOption(HomeScreen.Bookmark)

/** The bookmarks of the earlier version's text `text`, each read on its own, the first of each id. */
const bookmarksOfOlderText = (text: unknown): readonly HomeScreen.Bookmark[] =>
  decodeOlderPayloadJson(text).pipe(
    Option.map(({ entries }) =>
      Array.dedupeWith(
        Array.filterMap(entries, (entry) => decodeBookmark(entry)),
        (left: HomeScreen.Bookmark, right: HomeScreen.Bookmark) => left.id === right.id
      )
    ),
    Option.getOrElse(() => [])
  )

const decodeSoftwareId = Schema.decodeUnknownOption(SoftwareId)

/**
 * The apps kept off the home screen, of `keptOffJson` read each on its own:
 * an item that is no `softwareId` (a newer launcher's, or damaged) is
 * dropped, not the home screen with it, and so is a `keptOff` that is no
 * list; each once.
 */
const keptOffOf = (keptOffJson: Option.Option<unknown>): readonly string[] =>
  keptOffJson.pipe(
    Option.filter(globalThis.Array.isArray),
    Option.map((items: readonly unknown[]) =>
      Array.dedupe(Array.filterMap(items, (item) => decodeSoftwareId(item)))
    ),
    Option.getOrElse(() => [])
  )

const decodeVersionJson = Schema.decodeUnknownEither(VersionJson)
const decodePayloadJson = Schema.decodeUnknownEither(PayloadJson)

/** Why `text` is damaged, said for a log. */
const damaged = (parseError: ParseResult.ParseError): HomeScreenText =>
  HomeScreenText.Damaged({ reason: ParseResult.TreeFormatter.formatErrorSync(parseError) })
const encodePayloadJson = Schema.encodeSync(PayloadJson)

/** What the home screen's text `text` holds. */
const readHomeScreenText = (text: unknown): HomeScreenText =>
  Either.match(decodeVersionJson(text), {
    onLeft: damaged,
    onRight: ({ version }) => {
      if (version > HOME_SCREEN_PAYLOAD_VERSION) {
        return HomeScreenText.FromNewerLauncher({ version })
      }
      if (Number.isInteger(version) && version >= 1 && version < HOME_SCREEN_PAYLOAD_VERSION) {
        return HomeScreenText.FromOlderLauncher({ version, bookmarks: bookmarksOfOlderText(text) })
      }
      if (version !== HOME_SCREEN_PAYLOAD_VERSION) {
        return HomeScreenText.Damaged({ reason: `no home screen has version ${version}` })
      }
      return Either.match(decodePayloadJson(text), {
        onLeft: damaged,
        onRight: ({ version: _version, entries, keptOff, ...keptProperties }) =>
          HomeScreenText.Readable({
            homeScreen: {
              ...keptProperties,
              entries: entriesOf(entries),
              keptOff: keptOffOf(keptOff),
            },
          }),
      })
    },
  })

/** `homeScreen` as text, at this build's version, with what it kept as read in its place. */
const homeScreenTextOf = ({ entries, keptOff, ...keptProperties }: HomeScreen.Type): string =>
  encodePayloadJson({
    ...keptProperties,
    version: HOME_SCREEN_PAYLOAD_VERSION,
    entries: Array.map(entries, jsonOfEntry),
    // Written only when it holds an app, as a launcher before it wrote none.
    keptOff: Option.liftPredicate(keptOff, Array.isNonEmptyReadonlyArray),
  })

export { HOME_SCREEN_PAYLOAD_VERSION, HomeScreenText, homeScreenTextOf, readHomeScreenText }
