/**
 * Starting a new home screen over the stored one, as a first run writes it:
 * the Owner's choice, after a confirmation, since it replaces what is
 * stored. Home offers it over one this build can't show (one an older
 * launcher saved, or whose text does not decode); Settings offers it over
 * any this build can change, as a reset.
 */

import { Array, Effect, Option } from 'effect'

import type { HomeScreenHttpApiClient } from '../clients/index.ts'
import {
  readServerCatalogSoftwareIds,
  type ServerCatalogReadFailure,
} from '../set-up-apps/server-catalog.ts'
import type { SetUpApp } from '../set-up-apps/set-up-app.ts'
import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import { makeFirstHomeScreen } from './home-screen-apps.ts'
import type { StoredHomeScreen } from './home-screen-resource.ts'
import * as HomeScreen from './home-screen.ts'
import { saveHomeScreen } from './save-home-screen.ts'

/**
 * Replaces `storedHomeScreen` with the home screen a first run writes (the
 * set-up apps of `setUpApps` that the server's own catalog lists, and no app
 * kept off), followed by `keptBookmarks`, over the version read, and answers
 * it as stored. Nothing else of the stored home screen stays: not its apps,
 * its other bookmarks, the apps kept off it, nor the entries this build
 * doesn't understand. Fails with `HomeScreenChangedElsewhere` when the server holds
 * a later version.
 */
const startNewHomeScreen = (
  storedHomeScreen: StoredHomeScreen,
  setUpApps: readonly SetUpApp[],
  keptBookmarks: readonly HomeScreen.Bookmark[]
): Effect.Effect<
  StoredHomeScreen,
  Effect.Effect.Error<ReturnType<typeof saveHomeScreen>> | ServerCatalogReadFailure,
  HomeScreenHttpApiClient | SignedInFhirBase
> =>
  Effect.flatMap(readServerCatalogSoftwareIds, (serverCatalogSoftwareIds) =>
    saveHomeScreen(
      Option.some(storedHomeScreen),
      Array.reduce(
        keptBookmarks,
        makeFirstHomeScreen(serverCatalogSoftwareIds, setUpApps),
        HomeScreen.withBookmark
      )
    )
  )

export { startNewHomeScreen }
