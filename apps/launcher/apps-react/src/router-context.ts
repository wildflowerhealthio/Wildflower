import { type QueryClient } from '@tanstack/react-query'
import { useRouteContext } from '@tanstack/react-router'
import { ClientRegistrationHttpApiClient } from '@wildflowerhealthio/app-catalog-core-js/registration'
import type { SignedInFhirBase } from '@wildflowerhealthio/apps-core-js'
import {
  HomeScreenHttpApiClient,
  PatientsHttpApiClient,
  ServerSupportHttpApiClient,
  SetContextHttpApiClient,
} from '@wildflowerhealthio/apps-core-js/clients'
import { AuthorizationServerHttpApiClient } from '@wildflowerhealthio/authorization-core/clients'
import {
  type CryptoRandom,
  cryptoRandomLayerFromWebCrypto,
} from '@wildflowerhealthio/kitchen-sink/crypto-random'
import { type BaseRouterContext } from '@wildflowerhealthio/shared-structures-react'
import { type Effect, Layer } from 'effect'

/** The services {@link sliceRuntimeLayer} provides. */
type SliceServices =
  | AuthorizationServerHttpApiClient
  | ClientRegistrationHttpApiClient
  | CryptoRandom
  | HomeScreenHttpApiClient
  | PatientsHttpApiClient
  | ServerSupportHttpApiClient
  | SetContextHttpApiClient

/**
 * What the slice's effects run with: its own services, and the signed-in
 * server's FHIR base, which only the composing app knows (`SignedInFhirBase`).
 */
type RuntimeLayer = Layer.Layer<SliceServices | SignedInFhirBase, never, never>

/**
 * Slice-local router-context shape — structurally a subset of the host
 * app's, but declared here so the slice doesn't import from the app.
 */
type RunAuthed = <A, E>(
  effect: Effect.Effect<A, E, Layer.Layer.Success<RuntimeLayer>>
) => Promise<A>

interface RouterContext {
  readonly queryClient: QueryClient
  readonly runAuthed: RunAuthed
  readonly runtimeLayer: RuntimeLayer
}

/**
 * The slice's clients, over the composing app's `HttpClient`, which sends
 * them to the session's server with its bearer: the server's list of
 * clients among them, which says what apps are set up, and its patients,
 * whom an app can be opened for. And the platform's
 * Web Crypto, which mints a bookmark's id.
 */
const sliceRuntimeLayer: Layer.Layer<
  SliceServices,
  never,
  Layer.Layer.Success<BaseRouterContext.RuntimeLayer>
> = Layer.mergeAll(
  AuthorizationServerHttpApiClient.layer,
  ClientRegistrationHttpApiClient.layer,
  HomeScreenHttpApiClient.layer,
  PatientsHttpApiClient.layer,
  ServerSupportHttpApiClient.layer,
  SetContextHttpApiClient.layer,
  cryptoRandomLayerFromWebCrypto(globalThis.crypto)
)

/**
 * The route context's `runAuthed`. The annotated `select` keeps the result
 * typed when the slice's router isn't registered (standalone build).
 */
const useRunAuthed = (): RunAuthed =>
  useRouteContext({ from: '__root__', select: (context: RouterContext) => context.runAuthed })

export { sliceRuntimeLayer, useRunAuthed }
export type { RouterContext, RunAuthed, RuntimeLayer }
