import { CryptoRandom } from '@wildflowerhealthio/kitchen-sink/crypto-random'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array, Effect, FastCheck as fc, Layer, Option, Record, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { HomeScreen, HomeScreenText, homeScreenTextOf, readHomeScreenText } from '../index.ts'
import {
  homeScreen as anyHomeScreen,
  bookmark as anyBookmark,
  catalogApp as anyCatalogApp,
} from './home-screen.test-helpers.ts'

const CATALOG = 'https://app-catalog.wildflowerhealth.io/'

const medications = HomeScreen.makeCatalogApp(
  { catalog: CATALOG, id: '51a557fd-12cb-427b-8136-5150f6ae5628' },
  Option.some('Wildflower Medications')
)
const plots = HomeScreen.makeCatalogApp(
  { catalog: CATALOG, id: 'a5ad037f-9814-4ffc-b8d3-9ef3ca0d0e0a' },
  Option.none()
)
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

const example = HomeScreen.make([medications, clinic, plots, pharmacy])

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
const KNOWN_PROPERTIES = ['type', 'catalog', 'id', 'name', 'subtitle', 'url']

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
    ...homeScreenProperties
  } = Schema.decodeSync(TextJson)(homeScreenTextOf(homeScreen))
  const isKnown = (entry: Record<string, unknown>): boolean =>
    entry['type'] === 'catalog-app' || entry['type'] === 'bookmark'
  return {
    unknownEntries: entries.filter((entry) => !isKnown(entry)),
    keptOnEntries: Object.fromEntries(
      entries
        .filter(isKnown)
        .map((entry) => [
          JSON.stringify(
            entry['type'] === 'catalog-app'
              ? [entry['type'], entry['catalog'], entry['id']]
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
  it('is versioned JSON, entries in order, a catalog app with its last-known name', () => {
    expect(JSON.parse(homeScreenTextOf(example))).toEqual({
      version: 1,
      entries: [
        {
          type: 'catalog-app',
          catalog: CATALOG,
          id: medications.id,
          name: 'Wildflower Medications',
        },
        {
          type: 'bookmark',
          id: clinic.id,
          name: 'My clinic',
          subtitle: 'Book a visit',
          url: 'https://clinic.example/book?from=wildflower',
        },
        { type: 'catalog-app', catalog: CATALOG, id: plots.id },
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
      version: 1,
      entries: [
        folder,
        { type: 'catalog-app', catalog: CATALOG, id: medications.id },
        brokenBookmark,
      ],
    })
    expect(readable(text)).toEqual(
      Option.some(
        HomeScreen.make([
          { type: 'unknown-entry', json: folder },
          { ...medications, name: Option.none() },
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
      version: 1,
      newerLayout: 'grid',
      entries: [{ type: 'bookmark', id: 'b', name: 'x', url: 'https://x.example/', colour: 'red' }],
    })
    expect(readable(text).pipe(Option.map(homeScreenTextOf), Option.map(JSON.parse))).toEqual(
      Option.some(JSON.parse(text))
    )
  })

  it('tells two catalogs’ apps of one id apart, and keeps a second entry of one key as read', () => {
    const homeScreen = HomeScreen.make([
      medications,
      { ...medications, catalog: 'https://other.example/' },
    ])
    expect(readHomeScreenText(homeScreenTextOf(homeScreen))).toEqual(
      HomeScreenText.Readable({ homeScreen })
    )
    const twice = JSON.stringify({
      version: 1,
      entries: [
        JSON.parse(homeScreenTextOf(HomeScreen.make([clinic]))).entries[0],
        { ...clinic, subtitle: 'x' },
      ],
    })
    expect(
      readable(twice).pipe(Option.map(({ entries }) => entries.map(({ type }) => type)))
    ).toEqual(Option.some(['bookmark', 'unknown-entry']))
  })

  it('reads a later version as a newer launcher’s, and anything not this shape as damaged', () => {
    expect(
      [
        JSON.stringify({ version: 2, entries: [] }),
        JSON.stringify({ version: 7, tiles: {} }),
        'not json',
        JSON.stringify({ entries: [] }),
        JSON.stringify({ version: 0, entries: [] }),
        JSON.stringify({ version: 1, entries: {} }),
        JSON.stringify([]),
      ].map((text) => readHomeScreenText(text)._tag)
    ).toEqual([
      'FromNewerLauncher',
      'FromNewerLauncher',
      'Damaged',
      'Damaged',
      'Damaged',
      'Damaged',
      'Damaged',
    ])
  })
})

describe('HomeScreen changes', () => {
  it('keep everything this build doesn’t understand, as it was and in order, through every edit', () => {
    fc.assert(
      fc.property(
        anyHomeScreen,
        anyCatalogApp,
        anyBookmark,
        fc.nat(),
        fc.nat(),
        (homeScreen, catalogApp, bookmark, first, second) => {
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
            HomeScreen.withCatalogAppNames(homeScreen, () => Option.some('Renamed')),
            HomeScreen.withBookmark(homeScreen, bookmark),
            HomeScreen.withCatalogApp(homeScreen, catalogApp),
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

  it('adds a catalog app at the end, once', () => {
    const once = HomeScreen.withCatalogApp(HomeScreen.make([clinic]), medications)
    expect([once, HomeScreen.withCatalogApp(once, medications)]).toEqual([
      HomeScreen.make([clinic, medications]),
      HomeScreen.make([clinic, medications]),
    ])
  })

  it('tells a catalog app by its catalog as well as its id', () => {
    const otherCatalogsMedications = { catalog: 'https://other.example/', id: medications.id }
    expect([
      HomeScreen.showsCatalogApp(example, medications),
      HomeScreen.showsCatalogApp(example, otherCatalogsMedications),
      HomeScreen.withoutCatalogApp(example, otherCatalogsMedications),
      HomeScreen.withoutCatalogApp(example, medications),
    ]).toEqual([true, false, example, HomeScreen.make([clinic, plots, pharmacy])])
  })

  it('removes the entry found by a key, and changes nothing for a key it doesn’t hold', () => {
    expect(HomeScreen.withoutEntry(example, HomeScreen.entryKeyOf(clinic))).toEqual(
      HomeScreen.make([medications, plots, pharmacy])
    )
    expect(HomeScreen.withoutEntry(example, 'not-on-it')).toBe(example)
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
      moved(medications, plots),
      moved(pharmacy, clinic),
      moved(clinic, clinic),
      HomeScreen.withEntryMoved(example, { movedEntryKey: 'not-on-it', toEntryKey: keyOf(clinic) }),
    ]).toEqual([
      Option.some(HomeScreen.make([clinic, plots, medications, pharmacy])),
      Option.some(HomeScreen.make([medications, pharmacy, clinic, plots])),
      Option.none(),
      Option.none(),
    ])
  })

  it('refreshes a catalog app’s last-known name, keeping it when the catalog names nothing', () => {
    expect(
      HomeScreen.withCatalogAppNames(example, (catalogApp) =>
        catalogApp.id === plots.id ? Option.some('Wildflower Plots') : Option.none()
      )
    ).toEqual(
      HomeScreen.make([
        medications,
        clinic,
        { ...plots, name: Option.some('Wildflower Plots') },
        pharmacy,
      ])
    )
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
    const withLab = HomeScreen.withBookmark(HomeScreen.make([medications, clinic]), bookmark)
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
        medications,
        clinic,
        labWith({ name: 'Lab results', subtitle: Option.none(), url: 'https://lab.example/' }),
      ]),
      HomeScreen.make([
        medications,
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
      HomeScreen.findEntry(example, HomeScreen.entryKeyOf(plots)),
      HomeScreen.findEntry(example, 'not-on-it'),
    ]).toEqual([Option.some(plots), Option.none()])
  })
})
