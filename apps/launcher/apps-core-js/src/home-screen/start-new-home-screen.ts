/**
 * Starting a new home screen over the stored one, as a first run writes it:
 * the Owner's choice, after a confirmation, since it replaces what is
 * stored. Home offers it over one this build can't show (one an older
 * launcher saved, or whose text does not decode); Settings offers it over
 * one it can, as a reset.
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
import { HomeScreenText } from './home-screen-payload.ts'
import type { StoredHomeScreen } from './home-screen-resource.ts'
import * as HomeScreen from './home-screen.ts'
import { saveHomeScreen } from './save-home-screen.ts'

/** The bookmarks a new start keeps of the home screen of `text`: those an older launcher saved, or none. */
const keptBookmarksOf = (text: HomeScreenText): readonly HomeScreen.Bookmark[] =>
  HomeScreenText.$is('FromOlderLauncher')(text) ? text.bookmarks : []

/**
 * Replaces `storedHomeScreen` with the home screen a first run writes (the
 * set-up apps of `setUpApps` that the server's own catalog lists), followed
 * by the bookmarks of one an older launcher saved, over the version read,
 * and answers it as stored. Fails with `HomeScreenChangedElsewhere` when the
 * server holds a later version.
 */
const startNewHomeScreen = (
  storedHomeScreen: StoredHomeScreen,
  setUpApps: readonly SetUpApp[]
): Effect.Effect<
  StoredHomeScreen,
  Effect.Effect.Error<ReturnType<typeof saveHomeScreen>> | ServerCatalogReadFailure,
  HomeScreenHttpApiClient | SignedInFhirBase
> =>
  Effect.flatMap(readServerCatalogSoftwareIds, (serverCatalogSoftwareIds) =>
    saveHomeScreen(
      Option.some(storedHomeScreen),
      Array.reduce(
        keptBookmarksOf(storedHomeScreen.text),
        makeFirstHomeScreen(serverCatalogSoftwareIds, setUpApps),
        HomeScreen.withBookmark
      )
    )
  )

export { startNewHomeScreen }
