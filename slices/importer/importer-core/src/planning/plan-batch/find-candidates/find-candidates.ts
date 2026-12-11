/**
 * Find candidates: an import's candidate queries answered, once, for the
 * plan's suggestions, by the server or by no server at all.
 *
 * @packageDocumentation
 */
import {
  type BatchReadRejected,
  type BatchSubmitFailure,
  type FhirR4ResourcesHttpApiClient,
  type MatchQuery,
  readInBatch,
  ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, HashMap, Option, type ParseResult } from 'effect'

import * as CandidateAnswers from './candidate-answers.ts'
import * as CandidateQueries from './candidate-queries.ts'

/**
 * How an import finds what the server holds of its records and of its
 * external references (`RecordReferences.Type`'s `external`): given their
 * queries, one answer per query, in the queries' order
 * ({@link findCandidatesOnServer}, or {@link noServer}).
 *
 * @remarks
 * It never sees the records themselves: `planImport` builds the queries and
 * gives each answer to the record or the reference that asked it
 * (`attributeAnswers`).
 */
type FindCandidates<out E, out R> = (
  queries: CandidateQueries.Type
) => Effect.Effect<CandidateAnswers.Type, E, R>

/** There is no server: nothing is found for any query, and nothing is sent. */
const noServer: FindCandidates<never, never> = (queries) =>
  Effect.succeed(CandidateAnswers.nothingFound(queries))

/** What finding candidates on the server can fail with: any failed search or read. A failed search is not "no match". */
type FindCandidatesFailure =
  | ResourceMatch.Failure
  | BatchSubmitFailure
  | BatchReadRejected
  | ParseResult.ParseError

/**
 * The candidates of `searches`, the records' and the external references',
 * from one `ResourceMatch.findCandidates` over both, every grade.
 *
 * @remarks
 * The two lists are sent as one, the records' first, so what comes back
 * splits at the number of records' searches.
 */
const findCandidatesOf = (
  searches: CandidateQueries.Searches<MatchQuery.Type>
): Effect.Effect<
  CandidateQueries.Searches<readonly ResourceMatch.Candidate[]>,
  ResourceMatch.Failure,
  FhirR4ResourcesHttpApiClient
> =>
  ResourceMatch.findCandidates([...searches.records, ...searches.externalReferences], {
    onlyCertainMatches: false,
    count: Option.none(),
  }).pipe(
    Effect.map(Arr.splitAt(searches.records.length)),
    Effect.map(([records, externalReferences]) => ({ records, externalReferences }))
  )

/**
 * The server records under `literalReferences`, each by its own literal
 * reference, from one batch of reads (`readInBatch`). A literal reference
 * the server holds nothing under has no entry.
 */
const readServerRecordsByLiteralReference = (
  literalReferences: readonly string[]
): Effect.Effect<
  HashMap.HashMap<string, FhirResourceWithId>,
  BatchSubmitFailure | BatchReadRejected | ParseResult.ParseError,
  FhirR4ResourcesHttpApiClient
> =>
  readInBatch(literalReferences).pipe(
    Effect.map(Arr.getSomes),
    Effect.map(
      Arr.map((serverRecord) => [literalReferenceOf(serverRecord), serverRecord] as const)
    ),
    Effect.map(HashMap.fromIterable)
  )

/**
 * The answers to `queries` from the FHIR server: the candidates of every
 * search ({@link findCandidatesOf}) and the server record under every
 * derived literal reference ({@link readServerRecordsByLiteralReference}),
 * the two sent at once, since neither needs the other's answer.
 *
 * @returns One answer per query, in the queries' order; fails when any
 *   search or read fails, since a failed search is not "no match"
 *
 * @remarks
 * The grading, certain, probable or possible, is `findCandidates`' own: it
 * searches by identifier, then by name for a Patient or a Practitioner
 * nothing was found for by identifier, and grades what it found.
 */
const findCandidatesOnServer: FindCandidates<
  FindCandidatesFailure,
  FhirR4ResourcesHttpApiClient
> = (queries) =>
  Effect.all(
    {
      candidates: findCandidatesOf(CandidateQueries.searchesOf(queries)),
      serverRecordsByLiteralReference: readServerRecordsByLiteralReference(
        CandidateQueries.derivedLiteralReferencesOf(queries)
      ),
    },
    { concurrency: 'unbounded' }
  ).pipe(
    Effect.map(({ candidates, serverRecordsByLiteralReference }) =>
      CandidateAnswers.make({
        records: Arr.zipWith(
          queries.records,
          candidates.records,
          ({ derivedLiteralReference }, candidatesOfRecord) =>
            CandidateAnswers.makeRecordAnswer({
              candidates: candidatesOfRecord,
              serverRecordUnderDerivedId: Option.flatMap(
                derivedLiteralReference,
                (literalReference) => HashMap.get(serverRecordsByLiteralReference, literalReference)
              ),
            })
        ),
        externalReferences: candidates.externalReferences,
      })
    )
  )

export { findCandidatesOnServer, noServer }
export type { FindCandidates, FindCandidatesFailure }
