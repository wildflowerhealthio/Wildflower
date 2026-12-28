/**
 * Writing the home screen the first time: `POST /Basic` with
 * `If-None-Exist` naming the home screen's search, so two tabs writing at
 * once make one home screen, and the second is answered with the first's.
 */

import { Data, Effect } from 'effect'

import { HomeScreenHttpApiClient } from '../clients/index.ts'
import { HomeScreenEndpoints } from '../http-api-definition/index.ts'
import { type SignedInFhirBase, signedInFhirBaseUrl } from '../signed-in-fhir-base.ts'
import {
  homeScreenSearchOf,
  makeHomeScreenResource,
  type StoredHomeScreen,
} from './home-screen-resource.ts'
import type * as HomeScreen from './home-screen.ts'
import { storedHomeScreenAfterWrite } from './read-home-screen.ts'

type CreateHomeScreen = (typeof HomeScreenHttpApiClient.Service)['home-screen']['CreateHomeScreen']

/** Why a create of the home screen failed: the request, or an answer that is not a stored `Basic`. */
type CreateHomeScreenFailure = Effect.Effect.Error<ReturnType<CreateHomeScreen>>

/** What a create of the home screen did. */
type HomeScreenCreation = Data.TaggedEnum<{
  /** The server held none, and now holds the one sent. */
  Created: { readonly storedHomeScreen: StoredHomeScreen }
  /** The server held one already, which it answered with, and wrote nothing. */
  Found: { readonly storedHomeScreen: StoredHomeScreen }
}>
const HomeScreenCreation = Data.taggedEnum<HomeScreenCreation>()

/**
 * Creates the home screen `homeScreen` on the signed-in server, unless it
 * holds one already.
 */
const createHomeScreen = (
  homeScreen: HomeScreen.Type
): Effect.Effect<
  HomeScreenCreation,
  CreateHomeScreenFailure,
  HomeScreenHttpApiClient | SignedInFhirBase
> =>
  Effect.gen(function* () {
    const fhirBaseUrl = yield* signedInFhirBaseUrl
    const client = yield* HomeScreenHttpApiClient
    const answer = yield* client['home-screen'].CreateHomeScreen({
      headers: {
        'if-none-exist': new URLSearchParams(homeScreenSearchOf(fhirBaseUrl)).toString(),
        prefer: HomeScreenEndpoints.RETURN_REPRESENTATION,
      },
      payload: makeHomeScreenResource(fhirBaseUrl, homeScreen),
    })
    const storedHomeScreen = yield* storedHomeScreenAfterWrite(answer.resource)
    return answer._tag === 'Created'
      ? HomeScreenCreation.Created({ storedHomeScreen })
      : HomeScreenCreation.Found({ storedHomeScreen })
  })

export { createHomeScreen, HomeScreenCreation }
export type { CreateHomeScreenFailure }
