/**
 * Match: an import's match queries answered against the server, once, for
 * the plan's suggestions, or against no server at all.
 *
 * @packageDocumentation
 */
import type { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'
import { Effect } from 'effect'

import { askServer, type MatchFailure } from './ask-server.ts'
import * as MatchAnswers from './match-answers.ts'
import type * as MatchQueries from './match-queries.ts'

/**
 * How an import finds what the server holds of its records and of its
 * external references (`RecordReferences.Type`'s `external`): given their
 * queries, one answer per query, in the queries' order
 * ({@link matchAgainstServer}, or {@link noServer}).
 *
 * @remarks
 * A matcher never sees the records themselves: `planImport` builds the
 * queries and gives each answer to the record or the reference that asked
 * it (`attributeAnswers`).
 */
type Matcher<out E, out R> = (queries: MatchQueries.Type) => Effect.Effect<MatchAnswers.Type, E, R>

/** There is no server: nothing is found for any query, and nothing is sent. */
const noServer: Matcher<never, never> = (queries) =>
  Effect.succeed(MatchAnswers.nothingFound(queries))

/**
 * Match against the FHIR server: the searches and the reads of derived ids
 * sent at once, graded by `fhir-r4`'s `ResourceMatch.findCandidates`
 * (`askServer`); fails when any search or read fails, since a failed search
 * is not "no match".
 */
const matchAgainstServer: Matcher<MatchFailure, FhirR4ResourcesHttpApiClient> = askServer

export { matchAgainstServer, noServer }
export type { Matcher }
