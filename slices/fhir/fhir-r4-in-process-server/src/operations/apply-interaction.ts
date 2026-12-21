import type { Effect } from 'effect'

import type { FhirResponse } from '../entities/fhir-exchange.ts'
import type * as Interaction from '../entities/interaction.ts'
import type * as Refusal from '../entities/refusal.ts'
import type * as ResourceStore from '../entities/resource-store.ts'

/**
 * Doing what an interaction asks of a store.
 *
 * @packageDocumentation
 */

/** What an interaction came to: its answer, and the store after it. */
interface Applied {
  readonly response: FhirResponse
  readonly store: ResourceStore.Type
}

/**
 * `interaction` applied to `store`. A read and a search answer from it and
 * give it back unchanged; a create, an update and each write in a Bundle
 * stamp the resource with the `Clock`'s time, a create under an id from
 * `Random`.
 *
 * A batch never fails as a whole: each entry's refusal is that entry's
 * `response`. A transaction fails with `TransactionEntryRefused` at its first
 * refused entry, and the caller keeps the store it passed in.
 */
declare const applyInteraction: (
  baseUrl: URL,
  store: ResourceStore.Type,
  interaction: Interaction.Type
) => Effect.Effect<Applied, Refusal.Type>

export { type Applied, applyInteraction }
