/** Requests to the server the page is signed in to, with its sign-in. */

import { FetchHttpClient, HttpClient, HttpClientError, HttpClientRequest } from '@effect/platform'
import { ClientRegistrationHttpApiClient } from '@wildflowerhealthio/app-catalog-core-js/registration'
import { AuthorizationServerHttpApiClient } from '@wildflowerhealthio/authorization-core/clients'
import { unwrapFiberFailure } from '@wildflowerhealthio/kitchen-sink'
import { Effect, Layer } from 'effect'

import type { ServerSession } from '../server-session/sign-in.ts'

/** The server's endpoints this page calls. */
type ServerApi = AuthorizationServerHttpApiClient | ClientRegistrationHttpApiClient

/**
 * The server's endpoints, every request sent under the authorization API
 * `session`'s server advertises and with its bearer. The clients name each path
 * from `/authorization`, that API's own directory, so it is resolved from the
 * one above. No trace headers: the server allows no others across origins.
 */
const serverApiLayer = ({
  accessToken,
  authorizationApiUrl,
}: ServerSession): Layer.Layer<ServerApi> =>
  Layer.mergeAll(
    AuthorizationServerHttpApiClient.layer,
    ClientRegistrationHttpApiClient.layer
  ).pipe(
    Layer.provide(
      Layer.effect(
        HttpClient.HttpClient,
        Effect.map(HttpClient.HttpClient, (httpClient) =>
          httpClient.pipe(
            HttpClient.mapRequest((request) =>
              request.pipe(
                HttpClientRequest.prependUrl(new URL('..', authorizationApiUrl).href),
                HttpClientRequest.bearerToken(accessToken)
              )
            ),
            HttpClient.withTracerPropagation(false)
          )
        )
      ).pipe(Layer.provide(FetchHttpClient.layer))
    )
  )

/** Runs `effect` against `session`'s server, rejecting with what it fails with. */
const runOnServer = async <A, E>(
  session: ServerSession,
  effect: Effect.Effect<A, E, ServerApi>
): Promise<A> => {
  try {
    return await Effect.runPromise(Effect.provide(effect, serverApiLayer(session)))
  } catch (failure) {
    throw unwrapFiberFailure(failure)
  }
}

/** Whether `failure` is the server refusing the sign-in itself: expired, or revoked. */
const isSignInRefused = (failure: unknown): boolean =>
  failure instanceof HttpClientError.ResponseError && failure.response.status === 401

export { isSignInRefused, runOnServer }
