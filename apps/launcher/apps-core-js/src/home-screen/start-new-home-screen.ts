/**
 * Starting a new home screen over a stored one whose text does not decode:
 * the Owner's choice, after a confirmation, since it replaces what is
 * stored.
 */

import type { HttpClient } from '@effect/platform'
import { Effect, Option, type ParseResult } from 'effect'

import type { CatalogSource } from '../catalogs/catalog-reading.ts'
import type { HomeScreenHttpApiClient } from '../clients/index.ts'
import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import { readDefaultHomeScreen } from './default-home-screen.ts'
import type { StoredHomeScreen } from './home-screen-resource.ts'
import { saveHomeScreen } from './save-home-screen.ts'

/**
 * Replaces `storedHomeScreen` with the default home screen for
 * `catalogSource` (`readDefaultHomeScreen`), over the version read, and
 * answers it as stored. Like a first run it registers nothing: a tile whose app isn't
 * added says so. Fails with `HomeScreenChangedElsewhere` when the server
 * holds a later version.
 */
const startNewHomeScreen = (
  storedHomeScreen: StoredHomeScreen,
  catalogSource: CatalogSource
): Effect.Effect<
  StoredHomeScreen,
  Effect.Effect.Error<ReturnType<typeof saveHomeScreen>> | ParseResult.ParseError,
  HomeScreenHttpApiClient | HttpClient.HttpClient | SignedInFhirBase
> =>
  Effect.flatMap(readDefaultHomeScreen(catalogSource), (defaultHomeScreen) =>
    saveHomeScreen(Option.some(storedHomeScreen), defaultHomeScreen)
  )

export { startNewHomeScreen }
