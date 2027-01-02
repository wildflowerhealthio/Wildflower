/**
 * The launcher's first run against a server, which holds no home screen yet:
 * it writes the first home screen, the apps that come with the server and
 * are set up on it (`makeFirstHomeScreen`). It runs whenever no home screen
 * is found.
 */

import { Effect } from 'effect'

import type { HomeScreenHttpApiClient } from '../clients/index.ts'
import {
  readServerCatalogSoftwareIds,
  type ServerCatalogReadFailure,
} from '../set-up-apps/server-catalog.ts'
import type { SetUpApp } from '../set-up-apps/set-up-app.ts'
import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import {
  createHomeScreen,
  type CreateHomeScreenFailure,
  type HomeScreenCreation,
} from './create-home-screen.ts'
import { makeFirstHomeScreen } from './home-screen-apps.ts'

/**
 * Reads the server's own catalog and writes the first home screen of the
 * apps it lists that are among `setUpApps` (`createHomeScreen`), answering
 * what that did.
 */
const setUpHomeScreen = (
  setUpApps: readonly SetUpApp[]
): Effect.Effect<
  HomeScreenCreation,
  ServerCatalogReadFailure | CreateHomeScreenFailure,
  HomeScreenHttpApiClient | SignedInFhirBase
> =>
  Effect.flatMap(readServerCatalogSoftwareIds, (serverCatalogSoftwareIds) =>
    createHomeScreen(makeFirstHomeScreen(serverCatalogSoftwareIds, setUpApps))
  )

export { setUpHomeScreen }
