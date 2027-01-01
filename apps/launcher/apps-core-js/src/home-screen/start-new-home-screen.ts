/**
 * Starting a new home screen over a stored one whose text does not decode:
 * the Owner's choice, after a confirmation, since it replaces what is
 * stored.
 */

import { Effect, Option } from 'effect'

import type { HomeScreenHttpApiClient } from '../clients/index.ts'
import {
  readServerCatalogSoftwareIds,
  type ServerCatalogReadFailure,
} from '../set-up-apps/server-catalog.ts'
import type { SetUpApp } from '../set-up-apps/set-up-app.ts'
import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import { makeFirstHomeScreen } from './home-screen-apps.ts'
import type { StoredHomeScreen } from './home-screen-resource.ts'
import { saveHomeScreen } from './save-home-screen.ts'

/**
 * Replaces `storedHomeScreen` with the home screen a first run writes (the
 * set-up apps of `setUpApps` that the server's own catalog lists), over the
 * version read, and answers it as stored. Fails with
 * `HomeScreenChangedElsewhere` when the server holds a later version.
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
      makeFirstHomeScreen(serverCatalogSoftwareIds, setUpApps)
    )
  )

export { startNewHomeScreen }
