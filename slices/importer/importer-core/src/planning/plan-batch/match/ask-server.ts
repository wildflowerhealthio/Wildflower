/**
 * Ask the server: Match against the FHIR server, the one matcher that sends
 * requests.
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
import { Array as Arr, Effect, Option, type ParseResult } from 'effect'

import * as MatchAnswers from './match-answers.ts'
import * as MatchQueries from './match-queries.ts'

/** What asking the server can fail with: any failed search or read. A failed search is not "no match". */
type MatchFailure =
  | ResourceMatch.Failure
  | BatchSubmitFailure
  | BatchReadRejected
  | ParseResult.ParseError

/**
 * What the read of a record's derived id (`derivedIdRead`) found, taken from
 * the front of the reads not yet given, and the reads left: nothing, and
 * every read left, when it has no derived id.
 */
const takeUnderDerivedId = (
  readsLeft: readonly Option.Option<FhirResourceWithId>[],
  derivedIdRead: Option.Option<string>
): [readonly Option.Option<FhirResourceWithId>[], Option.Option<FhirResourceWithId>] =>
  Option.isSome(derivedIdRead)
    ? [Arr.drop(readsLeft, 1), Option.flatten(Arr.head(readsLeft))]
    : [readsLeft, Option.none()]

/**
 * The answers to `queries` from one batch of searches and one batch of
 * reads: each record query's search's candidates and what the read of its
 * derived id found, each external reference query's search's candidates.
 *
 * @param candidatesOfSearches - Each search's candidates, in the order of
 *   `MatchQueries.searchesOf`
 * @param serverRecordsUnderDerivedIds - What each read found, in the order
 *   of `MatchQueries.derivedIdReadsOf`
 *
 * @remarks
 * The searches were asked records first, so their answers split at the
 * number of records. The reads were asked only for the records with a
 * derived id, in record order, so each such record takes the next.
 */
const answersOf = (
  queries: MatchQueries.Type,
  candidatesOfSearches: readonly (readonly ResourceMatch.Candidate[])[],
  serverRecordsUnderDerivedIds: readonly Option.Option<FhirResourceWithId>[]
): MatchAnswers.Type => {
  const [candidatesOfRecords, candidatesOfExternalReferences] = Arr.splitAt(
    candidatesOfSearches,
    queries.records.length
  )
  const [, serverRecordsUnderDerivedIdsOfRecords] = Arr.mapAccum(
    queries.records.map(({ derivedIdRead }) => derivedIdRead),
    serverRecordsUnderDerivedIds,
    takeUnderDerivedId
  )
  return MatchAnswers.make({
    records: Arr.zipWith(
      candidatesOfRecords,
      serverRecordsUnderDerivedIdsOfRecords,
      (candidates, serverRecordUnderDerivedId) =>
        MatchAnswers.makeRecordAnswer({ candidates, serverRecordUnderDerivedId })
    ),
    externalReferences: candidatesOfExternalReferences,
  })
}

/**
 * Match against the FHIR server: the answers to `queries` from one
 * `ResourceMatch.findCandidates` over every search, every grade, and one
 * batch of reads (`readInBatch`) of every derived id, the two sent at once,
 * since neither needs the other's answer.
 *
 * @returns One answer per query, in the queries' order; fails when any
 *   search or read fails, since a failed search is not "no match"
 *
 * @remarks
 * The grading, certain, probable or possible, is `findCandidates`' own: it
 * searches by identifier, then by name for a Patient or a Practitioner
 * nothing was found for by identifier, and grades what it found.
 */
const askServer = (
  queries: MatchQueries.Type
): Effect.Effect<MatchAnswers.Type, MatchFailure, FhirR4ResourcesHttpApiClient> =>
  Effect.all(
    [
      ResourceMatch.findCandidates(MatchQueries.searchesOf(queries), {
        onlyCertainMatches: false,
        count: Option.none(),
      }),
      readInBatch(MatchQueries.derivedIdReadsOf(queries)),
    ],
    { concurrency: 'unbounded' }
  ).pipe(
    Effect.map(([candidatesOfSearches, serverRecordsUnderDerivedIds]) =>
      answersOf(queries, candidatesOfSearches, serverRecordsUnderDerivedIds)
    )
  )

export { askServer }
export type { MatchFailure }
