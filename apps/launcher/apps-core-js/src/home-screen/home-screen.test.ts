import { CryptoRandom } from '@wildflowerhealthio/kitchen-sink/crypto-random'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array, Effect, FastCheck as fc, Layer, Option, Record, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { HomeScreen, HomeScreenText, homeScreenTextOf, readHomeScreenText } from '../index.ts'
import {
  homeScreen as anyHomeScreen,
  bookmark as anyBookmark,
  app as anyApp,
} from './home-screen.test-helpers.ts'

const appCatalog = HomeScreen.makeApp('06aca74c-62ff-491a-a66f-400c23e5e945')
const serverDocs = HomeScreen.makeApp('36a8d5fb-cb9e-4353-b0b8-42d98632216a')
const clinic: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: '0f0e0d0c-0b0a-4908-8706-050403020100',
  name: 'My clinic',
  subtitle: Option.some('Book a visit'),
  url: 'https://clinic.example/book?from=wildflower',
}
const pharmacy: HomeScreen.Bookmark = {
  type: 'bookmark',
  id: '1f1e1d1c-1b1a-4918-9716-151413121110',
  name: 'Pharmacy',
  subtitle: Option.none(),
  url: 'https://pharmacy.example/',
}

const example = HomeScreen.make([appCatalog, clinic, serverDocs, pharmacy])

/** The home screen `text` holds, when it is readable. */
const readable = (text: string): Option.Option<HomeScreen.Type> =>
  Option.some(readHomeScreenText(text)).pipe(
    Option.filter(HomeScreenText.$is('Readable')),
    Option.map(({ homeScreen }) => homeScreen)
  )

const JsonObject = Schema.Record({ key: Schema.String, value: Schema.Unknown })
const TextJson = Schema.parseJson(
  Schema.Struct({ version: Schema.Number, entries: Schema.Array(JsonObject) }, JsonObject)
)

/** The properties of an entry this build understands. */
const KNOWN_PROPERTIES = ['type', 'softwareId', 'id', 'name', 'subtitle', 'url']

/**
 * What a home screen's text holds that this build doesn't understand: its
 * readable entries' properties keyed as `HomeScreen.entryKeyOf` keys them.
 */
interface NotUnderstood {
  /** The entries of a kind it can't read, in order, as written. */
  readonly unknownEntries: readonly unknown[]
  /** Each readable entry's unknown properties, by its key. */
  readonly keptOnEntries: Readonly<Record<string, unknown>>
  /** The home screen's own unknown properties. */
  readonly homeScreenProperties: Readonly<Record<string, unknown>>
}

/** What `homeScreen`'s text, as written, holds that this build doesn't understand. */
const notUnderstoodOf = (homeScreen: HomeScreen.Type): NotUnderstood => {
  const {
    entries,
    version: _version,
    keptOff: _keptOff,
    ...homeScreenProperties
  } = Schema.decodeSync(TextJson)(homeScreenTextOf(homeScreen))
  const isKnown = (entry: Record<string, unknown>): boolean =>
    entry['type'] === 'app' || entry['type'] === 'bookmark'
  return {
    unknownEntries: entries.filter((entry) => !isKnown(entry)),
    keptOnEntries: Object.fromEntries(
      entries
        .filter(isKnown)
        .map((entry) => [
          JSON.stringify(
            entry['type'] === 'app'
              ? [entry['type'], entry['softwareId']]
              : [entry['type'], entry['id']]
          ),
          Record.filter(entry, (_value, key) => !KNOWN_PROPERTIES.includes(key)),
        ])
    ),
    homeScreenProperties,
  }
}

/**
 * `notUnderstood` as an edit leaves it: the entries it added bring their
 * own, and `removedKey`'s go with it.
 */
const expectKept = (
  before: NotUnderstood,
  after: NotUnderstood,
  removedKey: Option.Option<string> = Option.none()
): void => {
  expect({
    unknownEntries: after.unknownEntries,
    keptOnEntries: Record.filter(after.keptOnEntries, (_value, key) => key in before.keptOnEntries),
    homeScreenProperties: after.homeScreenProperties,
  }).toEqual({
    ...before,
    keptOnEntries: Record.filter(
      before.keptOnEntries,
      (_value, key) => !Option.contains(removedKey, key)
    ),
  })
}

describe('the home screen’s text', () => {
  it('reads the apps kept off it each on its own, dropping what is no softwareId', () => {
    const text = JSON.stringify({
      version: 2,
      entries: [],
      keptOff: ['lister', 1, '', { softwareId: 'a' }, 'lister', 'gone'],
    })
    expect(readHomeScreenText(text)).toEqual(
      HomeScreenText.Readable({ homeScreen: { entries: [], keptOff: ['lister', 'gone'] } })
    )
    expect(readHomeScreenText(JSON.stringify({ version: 2, entries: [], keptOff: 'x' }))).toEqual(
      HomeScreenText.Readable({ homeScreen: { entries: [], keptOff: [] } })
    )
  })

  it('writes the apps kept off it only when there are some, and reads none when it names none', () => {
    const keptOff = HomeScreen.withAppKeptOff(example, 'lister')
    expect([
      'keptOff' in JSON.parse(homeScreenTextOf(example)),
      JSON.parse(homeScreenTextOf(keptOff)).keptOff,
      readHomeScreenText(homeScreenTextOf(keptOff)),
    ]).toEqual([false, ['lister'], HomeScreenText.Readable({ homeScreen: keptOff })])
  })

  it('is versioned JSON, entries in order, an app by its softwareId alone', () => {
    expect(JSON.parse(homeScreenTextOf(example))).toEqual({
      version: 2,
      entries: [
        { type: 'app', softwareId: appCatalog.softwareId },
        {
          type: 'bookmark',
          id: clinic.id,
          name: 'My clinic',
          subtitle: 'Book a visit',
          url: 'https://clinic.example/book?from=wildflower',
        },
        { type: 'app', softwareId: serverDocs.softwareId },
        { type: 'bookmark', id: pharmacy.id, name: 'Pharmacy', url: 'https://pharmacy.example/' },
      ],
    })
  })

  it('reads back every home screen it writes, what it doesn’t understand included', () => {
    fc.assert(
      fc.property(anyHomeScreen, (homeScreen) => {
        expect(readHomeScreenText(homeScreenTextOf(homeScreen))).toEqual(
          HomeScreenText.Readable({ homeScreen })
        )
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })

  it('keeps an entry of an unknown kind, or one that doesn’t read as its kind, in its place', () => {
    const folder = { type: 'folder', name: 'Health', entries: [] }
    const brokenBookmark = { type: 'bookmark', id: 'b', name: 'x', url: 'javascript:alert(1)' }
    const text = JSON.stringify({
      version: 2,
      entries: [folder, { type: 'app', softwareId: appCatalog.softwareId }, brokenBookmark],
    })
    expect(readable(text)).toEqual(
      Option.some(
        HomeScreen.make([
          { type: 'unknown-entry', json: folder },
          appCatalog,
          { type: 'unknown-entry', json: brokenBookmark },
        ])
      )
    )
    expect(readable(text).pipe(Option.map(homeScreenTextOf), Option.map(JSON.parse))).toEqual(
      Option.some(JSON.parse(text))
    )
  })

  it('keeps properties it doesn’t know, on an entry and on the home screen', () => {
    const text = JSON.stringify({
      version: 2,
      newerLayout: 'grid',
      entries: [{ type: 'bookmark', id: 'b', name: 'x', url: 'https://x.example/', colour: 'red' }],
    })
    expect(readable(text).pipe(Option.map(homeScreenTextOf), Option.map(JSON.parse))).toEqual(
      Option.some(JSON.parse(text))
    )
  })

  it('keeps a second entry of one key as read', () => {
    const twice = JSON.stringify({
      version: 2,
      entries: [
        JSON.parse(homeScreenTextOf(HomeScreen.make([clinic]))).entries[0],
        { ...clinic, subtitle: 'x' },
      ],
    })
    expect(
      readable(twice).pipe(Option.map(({ entries }) => entries.map(({ type }) => type)))
    ).toEqual(Option.some(['bookmark', 'unknown-entry']))
  })

  it('reads a later version as a newer launcher’s, an earlier one as an older launcher’s, and anything not this shape as damaged', () => {
    expect(
      [
        JSON.stringify({ version: 3, entries: [] }),
        JSON.stringify({ version: 7, tiles: {} }),
        JSON.stringify({ version: 1, entries: [{ type: 'catalog-app', id: 'x' }] }),
        JSON.stringify({ version: 1, tiles: {} }),
        'not json',
        JSON.stringify({ entries: [] }),
        JSON.stringify({ version: 0, entries: [] }),
        JSON.stringify({ version: 1.5, entries: [] }),
        JSON.stringify({ version: 2, entries: {} }),
        JSON.stringify([]),
      ].map((text) => readHomeScreenText(text)._tag)
    ).toEqual([
      'FromNewerLauncher',
      'FromNewerLauncher',
      'FromOlderLauncher',
      'FromOlderLauncher',
      'Damaged',
      'Damaged',
      'Damaged',
      'Damaged',
      'Damaged',
      'Damaged',
    ])
  })

  it('keeps an older launcher’s bookmarks, each read on its own, and nothing else of it', () => {
    const text = JSON.stringify({
      version: 1,
      entries: [
        { type: 'catalog-app', catalog: 'https://app-catalog.wildflowerhealth.io/', id: 'x' },
        JSON.parse(homeScreenTextOf(HomeScreen.make([clinic]))).entries[0],
        { type: 'bookmark', id: 'broken', name: 'x', url: 'javascript:alert(1)' },
        JSON.parse(homeScreenTextOf(HomeScreen.make([pharmacy]))).entries[0],
        { ...JSON.parse(homeScreenTextOf(HomeScreen.make([clinic]))).entries[0], name: 'Again' },
      ],
    })
    expect(readHomeScreenText(text)).toEqual(
      HomeScreenText.FromOlderLauncher({ version: 1, bookmarks: [clinic, pharmacy] })
    )
  })
})

describe('HomeScreen changes', () => {
  it('keep everything this build doesn’t understand, as it was and in order, through every edit', () => {
    fc.assert(
      fc.property(
        anyHomeScreen,
        anyApp,
        anyBookmark,
        fc.nat(),
        fc.nat(),
        (homeScreen, app, bookmark, first, second) => {
          const known = HomeScreen.knownEntriesOf(homeScreen)
          const keyAt = (index: number): string =>
            Array.get(known, index % Math.max(known.length, 1)).pipe(
              Option.map(HomeScreen.entryKeyOf),
              Option.getOrElse(() => 'none')
            )
          const before = notUnderstoodOf(homeScreen)
          const kept = [
            Option.getOrElse(
              HomeScreen.withEntryMoved(homeScreen, {
                movedEntryKey: keyAt(first),
                toEntryKey: keyAt(second),
              }),
              () => homeScreen
            ),
            HomeScreen.withBookmarkEdited(homeScreen, keyAt(first), {
              name: 'Edited',
              subtitle: Option.none(),
              url: 'https://edited.example/',
            }),
            HomeScreen.withBookmark(homeScreen, bookmark),
            HomeScreen.withApp(homeScreen, app.softwareId),
          ]
          for (const edited of kept) expectKept(before, notUnderstoodOf(edited))
          expectKept(
            before,
            notUnderstoodOf(HomeScreen.withoutEntry(homeScreen, keyAt(first))),
            Option.some(keyAt(first))
          )
        }
      ),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })

  it('adds an app at the end, once', () => {
    const once = HomeScreen.withApp(HomeScreen.make([clinic]), appCatalog.softwareId)
    expect([once, HomeScreen.withApp(once, appCatalog.softwareId)]).toEqual([
      HomeScreen.make([clinic, appCatalog]),
      HomeScreen.make([clinic, appCatalog]),
    ])
  })

  it('keeps only the apps asked for, and gives back the very home screen when it keeps them all', () => {
    expect([
      HomeScreen.withAppsKeptIf(example, (softwareId) => softwareId !== serverDocs.softwareId),
      HomeScreen.withAppsKeptIf(example, () => false),
    ]).toEqual([
      HomeScreen.make([appCatalog, clinic, pharmacy]),
      HomeScreen.make([clinic, pharmacy]),
    ])
    expect(HomeScreen.withAppsKeptIf(example, () => true)).toBe(example)
  })

  it('removes the entry found by a key, and changes nothing for a key it doesn’t hold', () => {
    expect(HomeScreen.withoutEntry(example, HomeScreen.entryKeyOf(clinic))).toEqual(
      HomeScreen.make([appCatalog, serverDocs, pharmacy])
    )
    expect(HomeScreen.withoutEntry(example, 'not-on-it')).toBe(example)
  })

  it('keeps an app taken off by hand, or declined, off it, until it is added again', () => {
    const takenOff = HomeScreen.withoutEntry(example, HomeScreen.entryKeyOf(serverDocs))
    const declined = HomeScreen.withAppKeptOff(takenOff, 'lister')
    const addedAgain = HomeScreen.withApp(declined, serverDocs.softwareId)
    expect([takenOff.keptOff, declined.keptOff, addedAgain.keptOff]).toEqual([
      [serverDocs.softwareId],
      [serverDocs.softwareId, 'lister'],
      ['lister'],
    ])
    expect(HomeScreen.withAppKeptOff(declined, 'lister')).toBe(declined)
    expect(HomeScreen.withAppKeptOff(example, serverDocs.softwareId)).toBe(example)
  })

  it('keeps only the apps asked for off it too', () => {
    const keptOff = HomeScreen.withAppKeptOff(HomeScreen.withAppKeptOff(example, 'lister'), 'gone')
    expect(
      HomeScreen.withAppsKeptIf(keptOff, (softwareId) => softwareId !== 'gone').keptOff
    ).toEqual(['lister'])
  })

  it('moves an entry to where another is, either way', () => {
    const keyOf = HomeScreen.entryKeyOf
    const moved = (
      movedEntry: HomeScreen.KnownEntry,
      toEntry: HomeScreen.KnownEntry
    ): Option.Option<HomeScreen.Type> =>
      HomeScreen.withEntryMoved(example, {
        movedEntryKey: keyOf(movedEntry),
        toEntryKey: keyOf(toEntry),
      })
    expect([
      moved(appCatalog, serverDocs),
      moved(pharmacy, clinic),
      moved(clinic, clinic),
      HomeScreen.withEntryMoved(example, { movedEntryKey: 'not-on-it', toEntryKey: keyOf(clinic) }),
    ]).toEqual([
      Option.some(HomeScreen.make([clinic, serverDocs, appCatalog, pharmacy])),
      Option.some(HomeScreen.make([appCatalog, pharmacy, clinic, serverDocs])),
      Option.none(),
      Option.none(),
    ])
  })

  it('adds a bookmark with a minted id, and edits it where it stands', async () => {
    const mintedId = '2a2b2c2d-2e2f-4a3b-8c3d-3e3f4a4b4c4d'
    const minting = Layer.succeed(CryptoRandom, {
      nextByte: Effect.succeed(0),
      nextUuid: Effect.succeed(mintedId),
    })
    const bookmark = await Effect.runPromise(
      HomeScreen.makeBookmark({
        name: 'Lab results',
        subtitle: Option.none(),
        url: 'https://lab.example/',
      }).pipe(Effect.provide(minting))
    )
    const withLab = HomeScreen.withBookmark(HomeScreen.make([appCatalog, clinic]), bookmark)
    const edited = HomeScreen.withBookmarkEdited(withLab, HomeScreen.entryKeyOf(bookmark), {
      name: 'Lab',
      subtitle: Option.some('Results'),
      url: 'https://lab.example/results',
    })
    const labWith = (fields: HomeScreen.BookmarkFields): HomeScreen.Bookmark => ({
      type: 'bookmark',
      id: mintedId,
      ...fields,
    })
    expect([withLab, edited]).toEqual([
      HomeScreen.make([
        appCatalog,
        clinic,
        labWith({ name: 'Lab results', subtitle: Option.none(), url: 'https://lab.example/' }),
      ]),
      HomeScreen.make([
        appCatalog,
        clinic,
        labWith({
          name: 'Lab',
          subtitle: Option.some('Results'),
          url: 'https://lab.example/results',
        }),
      ]),
    ])
  })

  it('finds an entry by its key', () => {
    expect([
      HomeScreen.findEntry(example, HomeScreen.entryKeyOf(serverDocs)),
      HomeScreen.findEntry(example, 'not-on-it'),
    ]).toEqual([Option.some(serverDocs), Option.none()])
  })
})
