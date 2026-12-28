/**
 * Writing the home screen over the version the launcher last read:
 * `PUT /Basic/{id}` with `If-Match`, so a change made meanwhile, in another
 * tab or on another device, is never written over.
 */

import { Effect, type ParseResult } from 'effect'

import { HomeScreenHttpApiClient } from '../clients/index.ts'
import { HomeScreenEndpoints } from '../http-api-definition/index.ts'
import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import { signedInFhirBaseUrl } from '../signed-in-fhir-base.ts'
import {
  homeScreenResourceOf,
  type StoredHomeScreen,
  storedHomeScreenOf,
  versionTagOf,
} from './home-screen-resource.ts'
import type * as HomeScreen from './home-screen.ts'

type UpdateHomeScreen = (typeof HomeScreenHttpApiClient.Service)['home-screen']['UpdateHomeScreen']

/**
 * Why a replace of the home screen failed: a later version stored
 * (`VersionChanged`), the request, or an answer that is not a stored `Basic`.
 */
type ReplaceHomeScreenFailure =
  | Effect.Effect.Error<ReturnType<UpdateHomeScreen>>
  | ParseResult.ParseError

/**
 * Replaces the stored home screen `storedHomeScreen` with `homeScreen`, only
 * if the server still holds the version read, and answers the version
 * written. Fails with `VersionChanged` when the server holds a later one.
 */
const replaceHomeScreen = (
  storedHomeScreen: Pick<StoredHomeScreen, 'id' | 'versionId'>,
  homeScreen: HomeScreen.Type
): Effect.Effect<
  StoredHomeScreen,
  ReplaceHomeScreenFailure,
  HomeScreenHttpApiClient | SignedInFhirBase
> =>
  Effect.gen(function* () {
    const fhirBaseUrl = yield* signedInFhirBaseUrl
    const client = yield* HomeScreenHttpApiClient
    const written = yield* client['home-screen'].UpdateHomeScreen({
      path: { id: storedHomeScreen.id },
      headers: {
        'if-match': versionTagOf(storedHomeScreen),
        prefer: HomeScreenEndpoints.RETURN_REPRESENTATION,
      },
      payload: { ...homeScreenResourceOf(fhirBaseUrl, homeScreen), id: storedHomeScreen.id },
    })
    return yield* storedHomeScreenOf(written)
  })

export { replaceHomeScreen }
export type { ReplaceHomeScreenFailure }
