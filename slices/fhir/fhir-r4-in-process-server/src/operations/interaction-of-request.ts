import type { Either } from 'effect'

import type { FhirRequest } from '../entities/fhir-exchange.ts'
import type * as Interaction from '../entities/interaction.ts'
import type * as Refusal from '../entities/refusal.ts'

/**
 * Which interaction a request is: the server's routing table.
 *
 * @packageDocumentation
 */

/**
 * The interaction `request`'s method, target and body name, or why it names
 * none: a method or target the server lacks, a body that is not what the
 * interaction takes, a search parameter the type lacks.
 */
declare const interactionOfRequest: (
  request: FhirRequest
) => Either.Either<Interaction.Type, Refusal.Type>

export { interactionOfRequest }
