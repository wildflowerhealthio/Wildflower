/**
 * Writing the home screen over the version the launcher last read:
 * `PUT /Basic/{id}` with `If-Match`, so a change made meanwhile, in another
 * tab or on another device, is never written over.
 */

import { Effect } from 'effect'

import { HomeScreenHttpApiClient } from '../clients/index.ts'
import { HomeScreenEndpoints } from '../http-api-definition/index.ts'
import type { SignedInFhirBase } from '../signed-in-fhir-base.ts'
import {
  rewriteHomeScreenResource,
  type StoredHomeScreen,
  versionTagOf,
} from './home-screen-resource.ts'
import type * as HomeScreen from './home-screen.ts'
import { storedHomeScreenAfterWrite } from './read-home-screen.ts'

type UpdateHomeScreen = (typeof HomeScreenHttpApiClient.Service)['home-screen']['UpdateHomeScreen']

/**
 * Why a replace of the home screen failed: a later version stored
 * (`VersionChanged`), the request, or an answer that is not a stored `Basic`.
 */
type ReplaceHomeScreenFailure =
  | Effect.Effect.Error<ReturnType<UpdateHomeScreen>>
  | Effect.Effect.Error<ReturnType<typeof storedHomeScreenAfterWrite>>

/**
 * Replaces the home screen in `storedHomeScreen` with `homeScreen`, only if
 * the server still holds the version read, and answers the version written.
 * Only the home screen's text changes: the resource is sent back as read.
 * Fails with `VersionChanged` when the server holds a later one.
 */
const replaceHomeScreen = (
  storedHomeScreen: StoredHomeScreen,
  homeScreen: HomeScreen.Type
): Effect.Effect<
  StoredHomeScreen,
  ReplaceHomeScreenFailure,
  HomeScreenHttpApiClient | SignedInFhirBase
> =>
  Effect.gen(function* () {
    const client = yield* HomeScreenHttpApiClient
    const written = yield* client['home-screen'].UpdateHomeScreen({
      path: { id: storedHomeScreen.id },
      headers: {
        'if-match': versionTagOf(storedHomeScreen),
        prefer: HomeScreenEndpoints.RETURN_REPRESENTATION,
      },
      payload: rewriteHomeScreenResource(storedHomeScreen, homeScreen),
    })
    return yield* storedHomeScreenAfterWrite(written)
  })

export { replaceHomeScreen }
export type { ReplaceHomeScreenFailure }
