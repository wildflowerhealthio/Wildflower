import type { Effect } from 'effect'

import type { FhirRequest, FhirResponse } from './entities/fhir-exchange.ts'
import type * as StoredResource from './entities/stored-resource.ts'

/**
 * A FHIR R4 server in the caller's process: the current store, and the one
 * way in.
 *
 * @packageDocumentation
 */

interface Server {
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
 * version. `baseUrl` is only written into answers (`fullUrl`, `next`,
 * `Location`); nothing is fetched from it.
 */
declare const make: (args: {
  readonly baseUrl: URL
  readonly seedResources: readonly StoredResource.IdentifiedResource[]
}) => Effect.Effect<Server>

export { make, type Server as Type }
