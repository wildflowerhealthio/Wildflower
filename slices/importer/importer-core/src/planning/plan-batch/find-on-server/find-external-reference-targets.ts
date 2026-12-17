/**
 * Find external reference targets: an import's external reference queries
 * answered, once, for the plan's links, by the server or by no server at all.
 *
 * @packageDocumentation
 */
import {
  type FhirR4ResourcesHttpApiClient,
  ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import { Effect } from 'effect'

import * as ExternalReferenceTargetAnswers from './external-reference-target-answers.ts'
import type * as ExternalReferenceTargetQueries from './external-reference-target-queries.ts'
import {
  namingStoredRecordUnreadable,
  type StoredRecordUnreadable,
} from './stored-record-unreadable.ts'

/**
 * How an import finds what the server holds of its external references'
 * targets: given their queries, one answer per query, in the queries' order
 * ({@link findExternalReferenceTargetsOnServer}, or {@link nothingFound}).
 *
 * @remarks
 * It never sees the external references themselves: `planImport` builds the
 * queries and assigns each answer to the external reference that asked it
 * (`assignExternalReferenceTargetAnswers`).
 */
type Type<out E, out R> = (
  externalReferenceTargetQueries: ExternalReferenceTargetQueries.Type
) => Effect.Effect<ExternalReferenceTargetAnswers.Type, E, R>

/** Nothing is found for any query, and nothing is sent: an import with no server. */
const nothingFound: Type<never, never> = (externalReferenceTargetQueries) =>
  Effect.succeed(ExternalReferenceTargetAnswers.nothingFound(externalReferenceTargetQueries))

/**
 * What finding external reference targets on the server can fail with: any
 * failed search, or a stored record a search answered with that the client
 * cannot read. A failed search is not "no match".
 */
type Failure = ResourceMatch.Failure | StoredRecordUnreadable

/**
 * The answers to `externalReferenceTargetQueries` from the FHIR server: each
 * target's resources found exactly, by identifier
 * (`ResourceMatch.searchExactly`).
 *
 * @returns One answer per query, in the queries' order; fails when any
 *   search fails, since a failed search is not "no match", and names a
 *   stored record it answered with that the client cannot read
 *   (`StoredRecordUnreadable`), since that record may be a target
 *
 * @remarks
 * Its searches are its own, apart from Find candidates': a type that both a
 * record and an external reference name is searched by identifier once by
 * each.
 */
const findExternalReferenceTargetsOnServer: Type<Failure, FhirR4ResourcesHttpApiClient> = (
  externalReferenceTargetQueries
) =>
  namingStoredRecordUnreadable(
    ResourceMatch.searchExactly(externalReferenceTargetQueries.map((query) => query.search))
  )

export { findExternalReferenceTargetsOnServer, nothingFound }
export type { Failure, Type }
