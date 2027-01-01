/**
 * `apps-core-js` — the launcher's apps: the apps set up on the signed-in
 * server, read from its list of clients, the Owner's home screen as the
 * server keeps it, and launching an app. The `HttpApi`s and clients it calls
 * are the `./http-api-definition` and `./clients` subpaths.
 */

export { createHomeScreen, HomeScreenCreation } from './home-screen/create-home-screen.ts'
export * as HomeScreen from './home-screen/home-screen.ts'
export {
  entryOfHomeTile,
  findSetUpApp,
  HomeTile,
  makeAppsNotOnHomeScreen,
  makeAppsOfferedForHomeScreen,
  makeFirstHomeScreen,
  makeHomeTiles,
  withoutAppsNotSetUp,
} from './home-screen/home-screen-apps.ts'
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
export { readHomeScreen, storedHomeScreenAfterWrite } from './home-screen/read-home-screen.ts'
export { replaceHomeScreen } from './home-screen/replace-home-screen.ts'
export { HomeScreenChangedElsewhere, saveHomeScreen } from './home-screen/save-home-screen.ts'
export { setUpHomeScreen } from './home-screen/set-up-home-screen.ts'
export { startNewHomeScreen } from './home-screen/start-new-home-screen.ts'
export { launchSetUpApp } from './launch/launch-set-up-app.ts'
export { makeLaunchTarget } from './launch/launch-target.ts'
export type { LaunchTargetParts } from './launch/launch-target.ts'
export { LAUNCH_PATIENTS_PAGE_SIZE, readLaunchPatients } from './launch/read-launch-patients.ts'
export { hasWhatTheLauncherNeeds, readServerSupport } from './server-support.ts'
export type { ServerSupport } from './server-support.ts'
export { appCatalogPageFor, signedInAppCatalogPage } from './set-up-apps/app-catalog-page.ts'
export { makeRestorableApps } from './set-up-apps/restorable-apps.ts'
export type { RestorableApp } from './set-up-apps/restorable-apps.ts'
export {
  readServerCatalog,
  readServerCatalogSoftwareIds,
  SERVER_CATALOG_SOFTWARE_IDS,
} from './set-up-apps/server-catalog.ts'
export type { ServerCatalogReadFailure } from './set-up-apps/server-catalog.ts'
export {
  LaunchPage,
  launchPageHostOf,
  readSetUpApps,
  setUpAppOf,
  SoftwareId,
} from './set-up-apps/set-up-app.ts'
export type { SetUpApp } from './set-up-apps/set-up-app.ts'
export { SignedInFhirBase, signedInFhirBaseUrl } from './signed-in-fhir-base.ts'
