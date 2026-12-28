/**
 * Generated home screens for the property tests: every value is one the
 * schema accepts, built rather than filtered, some carrying what only a
 * newer launcher would write.
 */

import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { FastCheck as fc, Option, Schema } from 'effect'

import { HomeScreen } from '../index.ts'

/** A canonical `https:` URL, as `AppCatalog.HttpsUrl` takes it. */
const httpsUrl: fc.Arbitrary<string> = fc
  .webUrl({ validSchemes: ['https'], withQueryParameters: true, withFragments: true })
  .map((url) => new URL(url).href)
  .filter(Schema.is(AppCatalog.HttpsUrl))

/** Text with no whitespace at either end, not empty, some of it not ASCII. */
const trimmedText: fc.Arbitrary<string> = fc.stringMatching(/^[^\s](?:[^\n]{0,30}[^\s])?$/u)

/** A JSON value a newer launcher might write, as `JSON.parse` gives it back. */
const json: fc.Arbitrary<unknown> = fc
  .jsonValue()
  .map((value): unknown => JSON.parse(JSON.stringify(value)))

/**
 * Properties a newer launcher might add to an entry or the home screen,
 * named so they can't be one this build knows.
 */
const newerProperties: fc.Arbitrary<Record<string, unknown>> = fc.dictionary(
  fc.stringMatching(/^newer[A-Za-z]{1,8}$/),
  json,
  { maxKeys: 3 }
)

const catalogApp: fc.Arbitrary<HomeScreen.CatalogApp> = fc
  .record({
    catalog: httpsUrl,
    id: fc.uuid(),
    name: fc.option(trimmedText, { nil: undefined }).map(Option.fromNullable),
    kept: newerProperties,
  })
  .map(({ kept, catalog, id, name }) => ({
    ...kept,
    ...HomeScreen.makeCatalogApp({ catalog, id }, name),
  }))

const bookmark: fc.Arbitrary<HomeScreen.Bookmark> = fc
  .record({
    id: fc.uuid(),
    name: trimmedText,
    subtitle: fc.option(trimmedText, { nil: undefined }).map(Option.fromNullable),
    url: httpsUrl,
    kept: newerProperties,
  })
  .map(({ kept, ...fields }) => ({ ...kept, type: 'bookmark' as const, ...fields }))

/** An entry only a newer launcher writes: of a kind this build doesn't know. */
const unknownEntry: fc.Arbitrary<HomeScreen.UnknownEntry> = fc
  .record({ type: fc.constantFrom('folder', 'widget'), contents: json })
  .map((entryJson) => ({ type: 'unknown-entry' as const, json: entryJson }))

/** The key a generated entry is told apart by. */
const generatedKeyOf = (entry: HomeScreen.Entry): string =>
  entry.type === 'unknown-entry' ? JSON.stringify(entry.json) : HomeScreen.entryKeyOf(entry)

/**
 * A home screen of up to twelve entries, no two sharing a key, some of a
 * kind this build doesn't know, with properties it doesn't know too.
 */
const homeScreen: fc.Arbitrary<HomeScreen.Type> = fc
  .tuple(
    fc.uniqueArray(fc.oneof(catalogApp, bookmark, unknownEntry), {
      selector: generatedKeyOf,
      maxLength: 12,
    }),
    newerProperties
  )
  .map(([entries, kept]) => ({ ...kept, entries }))

export { bookmark, catalogApp, homeScreen, httpsUrl, trimmedText }
