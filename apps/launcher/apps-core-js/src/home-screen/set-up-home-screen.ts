/**
 * The launcher's first run against a server, which holds no home screen yet:
 * it adds Wildflower's starting apps to the server with no confirmation (the
 * list ships inside the launcher), then writes the default home screen. It
 * runs whenever no home screen is found.
 */

import { Effect, type ParseResult } from 'effect'

import { addCatalogApp } from '../catalog-app-registration/catalog-app-changes.ts'
import type { CatalogSource } from '../catalogs/catalog-reading.ts'
import type { ClientRegistrationHttpApiClient, HomeScreenHttpApiClient } from '../clients/index.ts'
import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import {
  createHomeScreen,
  type CreateHomeScreenFailure,
  type HomeScreenCreation,
} from './create-home-screen.ts'
import { bundledDefaultAppsOf, makeDefaultHomeScreen } from './default-home-screen.ts'

/**
 * Sets up the home screen from the copy of `catalogSource` this build
 * carries: registers each default app as Add does, one at a time, then
 * writes the default home screen (`createHomeScreen`), answering what that
 * did.
 *
 * An app the server won't register is logged and passed over: its tile then
 * shows that it needs adding. The catalog read live never comes into it, so
 * nothing published since this build can change what is registered.
 */
const setUpHomeScreen = (
  catalogSource: CatalogSource
): Effect.Effect<
  HomeScreenCreation,
  ParseResult.ParseError | CreateHomeScreenFailure,
  ClientRegistrationHttpApiClient | HomeScreenHttpApiClient | SignedInFhirBase
> =>
  Effect.gen(function* () {
    const defaultApps = yield* bundledDefaultAppsOf(catalogSource)
    yield* Effect.forEach(
      defaultApps,
      ({ app, clientMetadata }) =>
        addCatalogApp(clientMetadata).pipe(
          Effect.catchAll((failure) =>
            Effect.logError(`Couldn’t add ${app.name} while setting up the home screen`, failure)
          )
        ),
      { discard: true }
    )
    return yield* createHomeScreen(makeDefaultHomeScreen(catalogSource.baseUrl, defaultApps))
  })

export { setUpHomeScreen }
