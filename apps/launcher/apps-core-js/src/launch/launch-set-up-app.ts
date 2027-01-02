/**
 * Launching an app set up on the server through HALO's `$set-context`: the
 * signed-in server mints a launch for the client registered for the app's
 * `softwareId`, and the Owner is sent to the app's launch page with it.
 */

import { Effect, type Option } from 'effect'

import { SetContextHttpApiClient } from '../clients/index.ts'
import type { SetUpApp } from '../set-up-apps/set-up-app.ts'
import { type SignedInFhirBase, signedInFhirBaseUrl } from '../signed-in-fhir-base.ts'
import { makeLaunchTarget } from './launch-target.ts'

type SetContext = (typeof SetContextHttpApiClient.Service)['set-context']['SetContext']

/**
 * Why a launch was not minted: the server's refusal (`SetContextRefused`,
 * `AppNotRegistered`, `InsufficientScope`), or the request failing.
 */
type SetContextFailure = Effect.Effect.Error<ReturnType<SetContext>>

/**
 * Mints a launch of `setUpApp`, its `softwareId` sent as `appID`, for the
 * patient `launchPatientId` names, sent as `patient`, or for no patient,
 * and answers the URL that opens it: its launch page with the signed-in
 * server as `iss` and the launch as `launch`, the patient nowhere in it. A
 * refusal fails with what the server answered, decoded; nothing navigates.
 */
const launchSetUpApp = (
  launchPatientId: Option.Option<string>,
  { softwareId, launchPage }: Pick<SetUpApp, 'softwareId' | 'launchPage'>
): Effect.Effect<string, SetContextFailure, SetContextHttpApiClient | SignedInFhirBase> =>
  Effect.gen(function* () {
    const fhirBaseUrl = yield* signedInFhirBaseUrl
    const client = yield* SetContextHttpApiClient
    const { launchId } = yield* client['set-context'].SetContext({
      payload: { appId: softwareId, patientId: launchPatientId },
    })
    return makeLaunchTarget({ launchPage, fhirBaseUrl, launchId })
  })

export { launchSetUpApp }
export type { SetContextFailure }
