/**
 * `apps-core-js` — the HALO app catalogs the launcher reads apps from, and
 * adding and removing a catalog app at the server's client registration
 * endpoint. The app registry's `HttpApi` and clients, and the client
 * registration endpoint's, are the `./http-api-definition` and `./clients`
 * subpaths.
 */

export {
  addCatalogApp,
  readCatalogAppStanding,
  removeCatalogApp,
} from './catalog-app-registration/catalog-app-changes.ts'
export {
  CatalogAppStanding,
  standingOfStoredClient,
  startsFromItsOwnApp,
} from './catalog-app-registration/catalog-app-standing.ts'
export {
  RequestedRegistration,
  requestedRegistrationOf,
} from './catalog-app-registration/requested-registration.ts'
export { launchUrlOf, whatAddingTrustsOf } from './catalog-app-registration/what-adding-trusts.ts'
export type { WhatAddingTrusts } from './catalog-app-registration/what-adding-trusts.ts'
export { CatalogReading, catalogTransport, readCatalogs } from './catalogs/catalog-reading.ts'
export type { CatalogReadFailure, CatalogSource } from './catalogs/catalog-reading.ts'
export { WILDFLOWER_CATALOG_SOURCE } from './catalogs/wildflower-catalog.ts'
