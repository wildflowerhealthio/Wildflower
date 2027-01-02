import type { HttpClient } from '@effect/platform'
import type { QueryClient } from '@tanstack/react-query'
import { AuthorizationRouterContext } from '@wildflowerhealthio/authorization-react'
import {
  buildSmartQueryClient,
  decodeFhirBaseUrl,
  smartHttpClientLayer,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { Effect, Layer, Option } from 'effect'

import type { ServerSession } from './sign-in.ts'

/**
 * The router context every signed-in route reads: the authorization slice's
 * runner over the page's {@link ServerSession}, the session itself, for
 * the page to say which server it manages, and `signInAgainToAllowMore`, for
 * a page whose token is short of what an action takes: a sign-in that asks the
 * server to show its limited page again (`boot.ts`).
 */
interface RouterContext {
  readonly queryClient: QueryClient
  readonly runAuthed: AuthorizationRouterContext.RunAuthed
  readonly runtimeLayer: AuthorizationRouterContext.RuntimeLayer
  readonly awaitAuthReady: () => Promise<void>
  readonly session: ServerSession
  readonly signInAgainToAllowMore: () => void
}

/**
 * The base the shared API client's request paths resolve against.
 * `authorization-core`'s `AuthorizationServerApi` names each path with the
 * API's own `/authorization` prefix (`/authorization/grants`), the directory
 * the server advertises as `wildflower_authorization_api`, so requests resolve
 * against the directory above it.
 *
 * @example
 * apiRequestBaseUrl('https://pavlov.wildflowerhealth.io/authorization/')
 * // → 'https://pavlov.wildflowerhealth.io/'
 */
const apiRequestBaseUrl = (authorizationApiUrl: string): string =>
  new URL('..', authorizationApiUrl).href

/**
 * The router context for `session`: every request the authorization slice's
 * client makes goes to the server's authorization API with the session's
 * bearer, over `transport` (`FetchHttpClient.layer` in the browser, a stub in
 * tests). The bearer is in hand before this is built, so nothing is re-sent on a
 * 401: it is a real one. `signInAgainToAllowMore` is the page's sign-in again
 * to be allowed more.
 */
const buildRouterContext = (
  session: ServerSession,
  transport: Layer.Layer<HttpClient.HttpClient>,
  signInAgainToAllowMore: () => void,
  queryClient: QueryClient = buildSmartQueryClient()
): RouterContext => {
  const httpLayer = smartHttpClientLayer(
    {
      fhirBaseUrl: decodeFhirBaseUrl(apiRequestBaseUrl(session.authorizationApiUrl)),
      accessToken: Option.some(session.accessToken),
    },
    transport
  )
  const runtimeLayer: AuthorizationRouterContext.RuntimeLayer = Layer.provideMerge(
    AuthorizationRouterContext.sliceRuntimeLayer,
    httpLayer
  )
  const runAuthed: AuthorizationRouterContext.RunAuthed = (effect, options) =>
    Effect.runPromise(Effect.provide(effect, runtimeLayer), options)
  return {
    queryClient,
    runAuthed,
    runtimeLayer,
    awaitAuthReady: () => Promise.resolve(),
    session,
    signInAgainToAllowMore,
  }
}

export { apiRequestBaseUrl, buildRouterContext }
export type { RouterContext }
