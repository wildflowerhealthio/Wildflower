/**
 * Ask the server: the second part of Match, the one that sends requests.
 *
 * @packageDocumentation
 */
import {
  type BatchReadRejected,
  type BatchSubmitFailure,
  type FhirR4ResourcesHttpApiClient,
  readInBatch,
  ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Effect, Option, type ParseResult } from 'effect'

import * as MatchQueries from './match-queries.ts'

/** What asking the server can fail with: any failed search or read. A failed search is not "no match". */
type MatchFailure =
  | ResourceMatch.Failure
  | BatchSubmitFailure
  | BatchReadRejected
  | ParseResult.ParseError

/** The server's answers to one set of match queries, each in the order it was asked. */
interface ServerAnswers {
  /** Each search's candidates, best grade first, in the order of `MatchQueries.searchesOf`. */
  readonly candidates: readonly (readonly ResourceMatch.Candidate[])[]
  /** What each read found, in the order of `MatchQueries.derivedIdReadsOf`. */
  readonly serverRecordsUnderDerivedIds: readonly Option.Option<FhirResourceWithId>[]
}

/**
 * The server's answers to `queries`: one `ResourceMatch.findCandidates` over
 * every search, every grade, and one batch of reads (`readInBatch`) of every
 * derived id, the two sent at once, since neither needs the other's answer.
 *
 * @returns The answers; fails when any search or read fails, since a failed
 *   search is not "no match"
 *
 * @remarks
 * The grading, certain, probable or possible, is `findCandidates`' own: it
 * searches by identifier, then by name for a Patient or a Practitioner
 * nothing was found for by identifier, and grades what it found.
 */
const askServer = (
  queries: MatchQueries.Type
): Effect.Effect<ServerAnswers, MatchFailure, FhirR4ResourcesHttpApiClient> =>
  Effect.all(
    {
      candidates: ResourceMatch.findCandidates(MatchQueries.searchesOf(queries), {
        onlyCertainMatches: false,
        count: Option.none(),
      }),
      serverRecordsUnderDerivedIds: readInBatch(MatchQueries.derivedIdReadsOf(queries)),
    },
    { concurrency: 'unbounded' }
  )

export { askServer }
export type { MatchFailure, ServerAnswers }
