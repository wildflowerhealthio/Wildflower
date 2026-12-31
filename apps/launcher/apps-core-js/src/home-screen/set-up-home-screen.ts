/**
 * The launcher's first run against a server, which holds no home screen yet:
 * it writes the default home screen, Wildflower's starting apps (the list
 * ships inside the launcher). It adds no app to the server: each tile asks
 * to be added when it is first opened. It runs whenever no home screen is
 * found.
 */

import { Effect, type ParseResult } from 'effect'

import type { CatalogSource } from '../catalogs/catalog-reading.ts'
import type { HomeScreenHttpApiClient } from '../clients/index.ts'
import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import {
  createHomeScreen,
  type CreateHomeScreenFailure,
  type HomeScreenCreation,
} from './create-home-screen.ts'
import { bundledDefaultAppsOf, makeDefaultHomeScreen } from './default-home-screen.ts'

/**
 * Sets up the home screen from the copy of `catalogSource` this build
 * carries: writes the default home screen (`createHomeScreen`), answering
 * what that did. Nothing is registered, so the server trusts no app the
 * Owner hasn't added. The catalog read live never comes into it, so nothing
 * published since this build can change what the home screen starts with.
 */
const setUpHomeScreen = (
  catalogSource: CatalogSource
): Effect.Effect<
  HomeScreenCreation,
  ParseResult.ParseError | CreateHomeScreenFailure,
  HomeScreenHttpApiClient | SignedInFhirBase
> =>
  bundledDefaultAppsOf(catalogSource).pipe(
    Effect.flatMap((defaultApps) =>
      createHomeScreen(makeDefaultHomeScreen(catalogSource.baseUrl, defaultApps))
    )
  )

export { setUpHomeScreen }
