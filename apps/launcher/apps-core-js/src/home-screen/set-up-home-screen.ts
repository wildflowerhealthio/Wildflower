/**
 * The launcher's first run against a server, which holds no home screen yet:
 * it writes the default home screen, Wildflower's starting apps (the list
 * ships inside the launcher) and the server's own. It adds no app to the
 * server: a tile whose app the server doesn't hold asks to add it. It runs
 * whenever no home screen is found.
 */

import type { HttpClient } from '@effect/platform'
import { Effect, type ParseResult } from 'effect'

import type { CatalogSource } from '../catalogs/catalog-reading.ts'
import type { HomeScreenHttpApiClient } from '../clients/index.ts'
import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import {
  createHomeScreen,
  type CreateHomeScreenFailure,
  type HomeScreenCreation,
} from './create-home-screen.ts'
import { readDefaultHomeScreen } from './default-home-screen.ts'

/**
 * Sets up the home screen: writes the default one for `catalogSource`
 * (`readDefaultHomeScreen`, `createHomeScreen`), answering what that did.
 * Nothing is registered, so the server trusts no app the Owner hasn't added.
 */
const setUpHomeScreen = (
  catalogSource: CatalogSource
): Effect.Effect<
  HomeScreenCreation,
  ParseResult.ParseError | CreateHomeScreenFailure,
  HomeScreenHttpApiClient | HttpClient.HttpClient | SignedInFhirBase
> => Effect.flatMap(readDefaultHomeScreen(catalogSource), createHomeScreen)

export { setUpHomeScreen }
