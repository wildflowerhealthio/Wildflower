/**
 * Plan lookups: the two things an import asks the server before it is
 * planned, each its own lookup. Find candidates asks about its records;
 * External reference lookups asks about its external references.
 *
 * @packageDocumentation
 */
import type { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'

import * as ExternalReferenceLookups from './external-reference-lookups.ts'
import * as FindCandidates from './find-candidates.ts'

/**
 * How an import finds what the server holds: of its records
 * (`findCandidates`) and of its external references
 * (`lookUpExternalReferences`). `planImport` runs the two at once; neither
 * sees the other's queries or answers.
 */
interface Type<out E, out R> {
  readonly findCandidates: FindCandidates.Type<E, R>
  readonly lookUpExternalReferences: ExternalReferenceLookups.Type<E, R>
}

/** Both lookups on the FHIR server. */
const onServer: Type<FindCandidates.Failure, FhirR4ResourcesHttpApiClient> = {
  findCandidates: FindCandidates.findCandidatesOnServer,
  lookUpExternalReferences: ExternalReferenceLookups.lookUpOnServer,
}

/** Nothing is found by either lookup, and nothing is sent: an import with no server. */
const nothingFound: Type<never, never> = {
  findCandidates: FindCandidates.nothingFound,
  lookUpExternalReferences: ExternalReferenceLookups.nothingFound,
}

export { nothingFound, onServer }
export type { Type }
