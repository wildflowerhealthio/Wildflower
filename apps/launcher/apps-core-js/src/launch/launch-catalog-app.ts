/**
 * Launching a catalog app through HALO's `$set-context`: the signed-in
 * server mints a launch for the client registered for the app's catalog
 * `id`, and the Owner is sent to the app's launch URL with it.
 */

import { Effect } from 'effect'

import { SetContextHttpApiClient } from '../clients/index.ts'
import { type SignedInFhirBase, signedInFhirBaseUrl } from '../signed-in-fhir-base.ts'
import { launchTargetOf } from './launch-target.ts'

type SetContext = (typeof SetContextHttpApiClient.Service)['set-context']['SetContext']

/**
 * Why a launch was not minted: the server's refusal (`SetContextRefused`,
 * `InsufficientScope`), no `$set-context` on the server (`EndpointMissing`),
 * or the request failing.
 */
type SetContextFailure = Effect.Effect.Error<ReturnType<SetContext>>

/**
 * Mints a launch of the app whose catalog `id` is `appId`, and answers the
 * URL that opens it: `launchUrl` with the signed-in server as `iss` and the
 * launch as `launch`. A refusal fails with what the server answered,
 * decoded; nothing navigates.
 */
const launchCatalogApp = ({
  appId,
  launchUrl,
}: {
  readonly appId: string
  readonly launchUrl: string
}): Effect.Effect<string, SetContextFailure, SetContextHttpApiClient | SignedInFhirBase> =>
  Effect.gen(function* () {
    const fhirBaseUrl = yield* signedInFhirBaseUrl
    const client = yield* SetContextHttpApiClient
    const { launchId } = yield* client['set-context'].SetContext({ payload: { appId } })
    return launchTargetOf({ launchUrl, fhirBaseUrl, launchId })
  })

export { launchCatalogApp }
export type { SetContextFailure }
