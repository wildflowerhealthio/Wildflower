import { CryptoRandom } from '@wildflowerhealthio/kitchen-sink/crypto-random'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Effect, Either, FastCheck as fc, Layer, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { HomeScreen, HomeScreenPayload } from '../index.ts'
import { homeScreen as anyHomeScreen } from './home-screen.test-helpers.ts'

const CATALOG = 'https://app-catalog.wildflowerhealth.io/'

const medications: HomeScreen.CatalogApp = {
  type: 'catalog-app',
  catalog: CATALOG,
  id: '51a557fd-12cb-427b-8136-5150f6ae5628',
}
const plots: HomeScreen.CatalogApp = {
  type: 'catalog-app',
  catalog: CATALOG,
  id: 'a5ad037f-9814-4ffc-b8d3-9ef3ca0d0e0a',
}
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

const decodePayload = Schema.decodeUnknownEither(HomeScreenPayload)
const encodePayload = Schema.encodeSync(HomeScreenPayload)

describe('HomeScreenPayload', () => {
  it('writes the home screen as versioned JSON, entries in order', () => {
    expect(JSON.parse(encodePayload(example))).toEqual({
      version: 1,
      entries: [
        { type: 'catalog-app', catalog: CATALOG, id: medications.id },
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

  it('reads back every home screen it writes', () => {
    fc.assert(
      fc.property(anyHomeScreen, (homeScreen) => {
        expect(decodePayload(encodePayload(homeScreen))).toEqual(Either.right(homeScreen))
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })

  it('reads no version but its own', () => {
    const unknownVersion = JSON.stringify({ version: 2, entries: [] })
    const noVersion = JSON.stringify({ entries: [] })
    expect([decodePayload(unknownVersion), decodePayload(noVersion)].map(Either.isLeft)).toEqual([
      true,
      true,
    ])
  })

  it('reads no text that is not a home screen', () => {
    const texts = [
      'not json',
      JSON.stringify({ version: 1, entries: [{ type: 'catalog-app', catalog: CATALOG }] }),
      JSON.stringify({ version: 1, entries: [{ ...clinic, subtitle: '', url: 'http://x/' }] }),
      // Two entries found by one id.
      JSON.stringify({ version: 1, entries: [medications, medications] }),
      // A bookmark to a URL a browser would treat as script.
      JSON.stringify({
        version: 1,
        entries: [{ type: 'bookmark', id: 'b', name: 'x', url: 'javascript:alert(1)' }],
      }),
    ]
    expect(texts.map((text) => Either.isLeft(decodePayload(text)))).toEqual(texts.map(() => true))
  })
})

describe('HomeScreen changes', () => {
  it('adds a catalog app at the end, once', () => {
    const once = HomeScreen.withCatalogApp(HomeScreen.make([clinic]), medications)
    expect([once, HomeScreen.withCatalogApp(once, medications)]).toEqual([
      HomeScreen.make([clinic, medications]),
      HomeScreen.make([clinic, medications]),
    ])
  })

  it('tells a catalog app by its catalog as well as its id', () => {
    const otherCatalogsMedications = { ...medications, catalog: 'https://other.example/' }
    expect([
      HomeScreen.showsCatalogApp(example, medications),
      HomeScreen.showsCatalogApp(example, otherCatalogsMedications),
      HomeScreen.withoutCatalogApp(example, otherCatalogsMedications),
      HomeScreen.withoutCatalogApp(example, medications),
    ]).toEqual([true, false, example, HomeScreen.make([clinic, plots, pharmacy])])
  })

  it('removes the entry found by an id', () => {
    expect([
      HomeScreen.withoutEntry(example, clinic.id),
      HomeScreen.withoutEntry(example, 'not-on-it'),
    ]).toEqual([HomeScreen.make([medications, plots, pharmacy]), example])
  })

  it('moves an entry to where another is, either way', () => {
    expect([
      HomeScreen.withEntryMoved(example, { movedEntryId: medications.id, toEntryId: plots.id }),
      HomeScreen.withEntryMoved(example, { movedEntryId: pharmacy.id, toEntryId: clinic.id }),
      HomeScreen.withEntryMoved(example, { movedEntryId: clinic.id, toEntryId: clinic.id }),
      HomeScreen.withEntryMoved(example, { movedEntryId: 'not-on-it', toEntryId: clinic.id }),
    ]).toEqual([
      Option.some(HomeScreen.make([clinic, plots, medications, pharmacy])),
      Option.some(HomeScreen.make([medications, pharmacy, clinic, plots])),
      Option.none(),
      Option.none(),
    ])
  })

  it('keeps every entry when one moves', () => {
    fc.assert(
      fc.property(
        anyHomeScreen.filter(({ entries }) => entries.length >= 2),
        fc.nat(),
        fc.nat(),
        (homeScreen, from, to) => {
          const ids = homeScreen.entries.map(HomeScreen.entryIdOf)
          const movedEntryId = ids[from % ids.length] ?? ''
          const toEntryId = ids[to % ids.length] ?? ''
          const moved = HomeScreen.withEntryMoved(homeScreen, { movedEntryId, toEntryId })
          expect(
            Option.map(moved, ({ entries }) => entries.map(HomeScreen.entryIdOf).toSorted())
          ).toEqual(movedEntryId === toEntryId ? Option.none() : Option.some(ids.toSorted()))
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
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
    const edited = HomeScreen.withBookmarkEdited(withLab, mintedId, {
      name: 'Lab',
      subtitle: Option.some('Results'),
      url: 'https://lab.example/results',
    })
    expect([withLab, edited]).toEqual([
      HomeScreen.make([
        medications,
        clinic,
        {
          type: 'bookmark',
          id: mintedId,
          name: 'Lab results',
          subtitle: Option.none(),
          url: 'https://lab.example/',
        },
      ]),
      HomeScreen.make([
        medications,
        clinic,
        {
          type: 'bookmark',
          id: mintedId,
          name: 'Lab',
          subtitle: Option.some('Results'),
          url: 'https://lab.example/results',
        },
      ]),
    ])
  })

  it('finds an entry by its id', () => {
    expect([
      HomeScreen.entryById(example, plots.id),
      HomeScreen.entryById(example, 'not-on-it'),
    ]).toEqual([Option.some(plots), Option.none()])
  })
})
