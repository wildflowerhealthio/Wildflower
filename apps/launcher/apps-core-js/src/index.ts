/**
 * `apps-core-js` — the HALO app catalogs the launcher reads apps from. The
 * app registry's `HttpApi` and clients are the `./http-api-definition` and
 * `./clients` subpaths.
 */

export { CatalogReading, catalogTransport, readCatalogs } from './catalogs/catalog-reading.ts'
export type { CatalogReadFailure, CatalogSource } from './catalogs/catalog-reading.ts'
export { PUBLIC_CATALOG_SOURCE } from './catalogs/public-catalog.ts'
