/**
 * The launcher's first run against a server, which holds no home screen yet:
 * it makes the default apps ready to launch, then writes the default home
 * screen.
 */

import { Effect, type ParseResult } from 'effect'

import { addCatalogApp } from '../catalog-app-registration/catalog-app-changes.ts'
import type { CatalogSource } from '../catalogs/catalog-reading.ts'
import type { ClientRegistrationHttpApiClient, HomeScreenHttpApiClient } from '../clients/index.ts'
import { EndpointMissing } from '../http-api-definition/endpoint-missing.ts'
import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import {
  createHomeScreen,
  type CreateHomeScreenFailure,
  type HomeScreenCreation,
} from './create-home-screen.ts'
import { bundledDefaultAppsOf, defaultHomeScreenOf } from './default-home-screen.ts'

/**
 * Sets up the home screen from the copy of `catalogSource` this build
 * carries: registers each default app as Add does, one at a time, then
 * writes the default home screen (`createHomeScreen`), answering what that
 * did.
 *
 * An app the server won't register is logged and passed over: its tile then
 * shows that it needs adding. A server with no registration endpoint is too
 * old for this launcher, so it fails with `EndpointMissing`, and nothing is
 * written.
 */
const setUpHomeScreen = (
  catalogSource: CatalogSource
): Effect.Effect<
  HomeScreenCreation,
  EndpointMissing | ParseResult.ParseError | CreateHomeScreenFailure,
  ClientRegistrationHttpApiClient | HomeScreenHttpApiClient | SignedInFhirBase
> =>
  Effect.gen(function* () {
    const defaultApps = yield* bundledDefaultAppsOf(catalogSource)
    yield* Effect.forEach(
      defaultApps,
      ({ app, clientMetadata }) =>
        addCatalogApp(clientMetadata).pipe(
          Effect.catchAll((failure) =>
            failure instanceof EndpointMissing
              ? Effect.fail(failure)
              : Effect.logError(
                  `Couldn’t add ${app.name} while setting up the home screen`,
                  failure
                )
          )
        ),
      { discard: true }
    )
    return yield* createHomeScreen(defaultHomeScreenOf(catalogSource.baseUrl, defaultApps))
  })

export { setUpHomeScreen }
