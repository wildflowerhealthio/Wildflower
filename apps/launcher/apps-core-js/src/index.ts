/**
 * `apps-core-js` — the HALO app catalogs the launcher reads apps from, adding
 * and removing a catalog app at the server's client registration endpoint,
 * the Owner's home screen as the server keeps it, and launching a catalog
 * app. The `HttpApi`s and clients it calls are the `./http-api-definition`
 * and `./clients` subpaths.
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
export {
  bundledDefaultAppsOf,
  defaultAppsOf,
  defaultHomeScreenOf,
} from './home-screen/default-home-screen.ts'
export type { DefaultApp } from './home-screen/default-home-screen.ts'
export * as HomeScreen from './home-screen/home-screen.ts'
export {
  HOME_SCREEN_PAYLOAD_VERSION,
  HomeScreenPayload,
} from './home-screen/home-screen-payload.ts'
export {
  HOME_SCREEN_CODE,
  HOME_SCREEN_EXTENSION_URL,
  homeScreenResourceOf,
  homeScreenSearchOf,
  LAUNCHER_ORIGIN,
  ownerReferenceOf,
  storedHomeScreenOf,
  versionTagOf,
} from './home-screen/home-screen-resource.ts'
export type { StoredHomeScreen } from './home-screen/home-screen-resource.ts'
export { listedAppOf } from './home-screen/listed-app.ts'
export { launchTargetOf } from './launch/launch-target.ts'
export type { LaunchTargetParts } from './launch/launch-target.ts'
