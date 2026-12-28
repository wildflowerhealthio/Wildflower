import { type QueryClient } from '@tanstack/react-query'
import { type BaseRouterContext } from '@wildflowerhealthio/shared-structures-react'
import { type Effect, Layer } from 'effect'

import {
  AppsAdminHttpApiClient,
  AppsHttpApiClient,
  ClientRegistrationHttpApiClient,
} from '@wildflowerhealthio/apps-core-js/clients'

type SliceServices = AppsHttpApiClient | AppsAdminHttpApiClient | ClientRegistrationHttpApiClient

type RuntimeLayer = Layer.Layer<SliceServices, never, never>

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

const sliceRuntimeLayer: Layer.Layer<
  SliceServices,
  never,
  Layer.Layer.Success<BaseRouterContext.RuntimeLayer>
> = Layer.mergeAll(
  AppsHttpApiClient.layer,
  AppsAdminHttpApiClient.layer,
  ClientRegistrationHttpApiClient.layer
)

export { sliceRuntimeLayer }
export type { RouterContext, RunAuthed, RuntimeLayer }
