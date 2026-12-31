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
export { CatalogReading, catalogTransport, readCatalog } from './catalogs/catalog-reading.ts'
export type { CatalogReadFailure, CatalogSource } from './catalogs/catalog-reading.ts'
export { readLauncherCatalogs } from './catalogs/launcher-catalogs.ts'
export { readServerCatalog } from './catalogs/server-catalog.ts'
export { WILDFLOWER_CATALOG_SOURCE } from './catalogs/wildflower-catalog.ts'
export { createHomeScreen, HomeScreenCreation } from './home-screen/create-home-screen.ts'
export {
  defaultAppsOf,
  makeDefaultHomeScreen,
  readDefaultHomeScreen,
} from './home-screen/default-home-screen.ts'
export type { DefaultApp } from './home-screen/default-home-screen.ts'
export * as HomeScreen from './home-screen/home-screen.ts'
export {
  HOME_SCREEN_PAYLOAD_VERSION,
  HomeScreenText,
  homeScreenTextOf,
  readHomeScreenText,
} from './home-screen/home-screen-payload.ts'
export {
  HOME_SCREEN_CODE,
  HOME_SCREEN_EXTENSION_URL,
  homeScreenSearchOf,
  LAUNCHER_ORIGIN,
  makeHomeScreenResource,
  ownerReferenceOf,
  rewriteHomeScreenResource,
  storedHomeScreenOf,
  versionTagOf,
} from './home-screen/home-screen-resource.ts'
export type { ResourceJson, StoredHomeScreen } from './home-screen/home-screen-resource.ts'
export { findListedApp } from './home-screen/listed-app.ts'
export { readHomeScreen, storedHomeScreenAfterWrite } from './home-screen/read-home-screen.ts'
export { replaceHomeScreen } from './home-screen/replace-home-screen.ts'
export { HomeScreenChangedElsewhere, saveHomeScreen } from './home-screen/save-home-screen.ts'
export { setUpHomeScreen } from './home-screen/set-up-home-screen.ts'
export { startNewHomeScreen } from './home-screen/start-new-home-screen.ts'
export { launchCatalogApp } from './launch/launch-catalog-app.ts'
export { makeLaunchTarget } from './launch/launch-target.ts'
export type { LaunchTargetParts } from './launch/launch-target.ts'
export { hasWhatTheLauncherNeeds, readServerSupport } from './server-support.ts'
export type { ServerSupport } from './server-support.ts'
export { SignedInFhirBase, signedInFhirBaseUrl } from './signed-in-fhir-base.ts'
