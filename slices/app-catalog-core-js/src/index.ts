/**
 * `app-catalog-core-js` — the schema of Wildflower's HALO App Catalog,
 * exported in the Effect-style namespace convention, and how a reader finds
 * apps in it: `search` by typed words, `filter` by tag and publisher, with
 * `tagsOf` and `publishersOf` to offer the choices; `scopePhraseOf` puts an
 * app's scope into words, and `requestedAccessOf` what the app asks for as a
 * whole.
 */

export * as AppCatalog from './app-catalog.ts'
export { filter, publishersOf, tagsOf } from './filter.ts'
export type { PublisherCount, SelectedFilters, TagCount } from './filter.ts'
export { search } from './search.ts'
export { scopePhraseOf } from './scope-phrase.ts'
export { requestedAccessOf } from './requested-access.ts'
export type { RequestedAccess } from './requested-access.ts'
