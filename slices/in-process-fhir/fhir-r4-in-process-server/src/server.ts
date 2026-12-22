import { DateTime, Effect, SynchronizedRef } from 'effect'

import type { FhirRequest, FhirResponse } from './entities/fhir-exchange.ts'
import * as Refusal from './entities/refusal.ts'
import * as ResourceStore from './entities/resource-store.ts'
import type * as StoredResource from './entities/stored-resource.ts'
import { applyRequest } from './operations/apply-interaction.ts'

/**
 * A FHIR R4 server in the caller's process: the current store, and the one
 * way in.
 *
 * @packageDocumentation
 */

interface Server {
  /**
   * The FHIR base the server answers as, written into its answers (`fullUrl`,
   * `next`, `Location`); nothing is fetched from it.
   */
  readonly baseUrl: URL
  /**
   * Answer `request`. Never fails: a refusal is answered as its
   * `OperationOutcome`. Requests are applied one at a time, so two writes
   * never interleave.
   */
  readonly handle: (request: FhirRequest) => Effect.Effect<FhirResponse>
  /** Every resource stored right now, for a test or a Reset control to read. */
  readonly storedResources: Effect.Effect<readonly StoredResource.Type[]>
}

/**
 * A server at `baseUrl` holding `seedResources`, each stored as its first
 * version, last updated when its own `meta.lastUpdated` says, or now when it
 * has none.
 */
const make = ({
  baseUrl,
  seedResources,
}: {
  readonly baseUrl: URL
  readonly seedResources: readonly StoredResource.IdentifiedResource[]
}): Effect.Effect<Server> =>
  Effect.gen(function* () {
    const seededAt = yield* DateTime.now
    const currentStore = yield* SynchronizedRef.make(ResourceStore.make(seedResources, seededAt))
    return {
      baseUrl,
      handle: (request) =>
        SynchronizedRef.modifyEffect(currentStore, (store) =>
          Effect.map(
            applyRequest(baseUrl, store, request),
            ({ response, store: storeAfter }) => [response, storeAfter] as const
          )
        ).pipe(Effect.catchAll((refusal) => Effect.succeed(Refusal.responseOf(refusal)))),
      storedResources: Effect.map(SynchronizedRef.get(currentStore), ResourceStore.all),
    }
  })

export { make, type Server as Type }
