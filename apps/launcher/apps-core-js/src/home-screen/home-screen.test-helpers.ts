/**
 * Generated home screens for the property tests: every value is one the
 * schema accepts, built rather than filtered.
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

const catalogApp: fc.Arbitrary<HomeScreen.CatalogApp> = fc.record({
  type: fc.constant('catalog-app'),
  catalog: httpsUrl,
  id: fc.uuid(),
})

const bookmark: fc.Arbitrary<HomeScreen.Bookmark> = fc.record({
  type: fc.constant('bookmark'),
  id: fc.uuid(),
  name: trimmedText,
  subtitle: fc.option(trimmedText, { nil: undefined }).map(Option.fromNullable),
  url: httpsUrl,
})

/** A home screen of up to twelve catalog apps and bookmarks, no two sharing an id. */
const homeScreen: fc.Arbitrary<HomeScreen.Type> = fc
  .uniqueArray(fc.oneof(catalogApp, bookmark), { selector: HomeScreen.entryIdOf, maxLength: 12 })
  .map(HomeScreen.make)

export { homeScreen, httpsUrl, trimmedText }
