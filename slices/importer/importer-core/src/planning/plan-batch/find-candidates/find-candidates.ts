/**
 * Find candidates: an import's queries answered, once, for the
 * plan's suggestions, by the server or by no server at all.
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
import { type FhirResourceWithId, literalReferenceOf } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, HashMap, Option, type ParseResult } from 'effect'

import * as CandidateAnswers from './candidate-answers.ts'
import * as CandidateQueries from './candidate-queries.ts'
import * as ExternalReferenceLookups from './external-reference-lookups.ts'

/**
 * What a `FindCandidates` gives: one answer per record query and one per
 * external reference query, each in its queries' order.
 */
interface Answers {
  readonly candidateAnswers: CandidateAnswers.Type
  readonly externalReferenceAnswers: readonly ExternalReferenceLookups.Answer[]
}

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
  candidateQueries: CandidateQueries.Type,
  externalReferenceQueries: readonly ExternalReferenceLookups.Query[]
) => Effect.Effect<Answers, E, R>

/** There is no server: nothing is found for any query, and nothing is sent. */
const noServer: FindCandidates<never, never> = (candidateQueries, externalReferenceQueries) =>
  Effect.succeed({
    candidateAnswers: CandidateAnswers.nothingFound(candidateQueries),
    externalReferenceAnswers: ExternalReferenceLookups.nothingFound(externalReferenceQueries),
  })

/** What finding candidates on the server can fail with: any failed search or read. A failed search is not "no match". */
type FindCandidatesFailure =
  | ResourceMatch.Failure
  | BatchSubmitFailure
  | BatchReadRejected
  | ParseResult.ParseError

/** The search results of an import's queries: the records' and the external references', each in its queries' order. */
interface SearchResults {
  readonly records: readonly ResourceMatch.SearchResult[]
  readonly externalReferences: readonly ResourceMatch.SearchResult[]
}

/**
 * The search results of `candidateQueries` and of `externalReferenceQueries`,
 * from one `ResourceMatch.search` over both, every grade.
 *
 * @remarks
 * The two lists are sent as one, the records' first, so what comes back
 * splits at the number of records' queries: `records` before it,
 * `externalReferences` after.
 */
const search = (
  candidateQueries: CandidateQueries.Type,
  externalReferenceQueries: readonly ExternalReferenceLookups.Query[]
): Effect.Effect<SearchResults, ResourceMatch.Failure, FhirR4ResourcesHttpApiClient> =>
  ResourceMatch.search(
    [...candidateQueries, ...externalReferenceQueries].map((query) => query.search),
    { onlyCertainMatches: false }
  ).pipe(
    Effect.map(Arr.splitAt(candidateQueries.length)),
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
 * The answers to an import's queries from what the server gave: each record
 * query's from its search result in `records` and the server record under
 * its derived literal reference, each external reference query's from the
 * exact matches of its search result in `externalReferences`.
 *
 * @returns One answer per query, in the queries' order
 */
const answersOf = (
  candidateQueries: CandidateQueries.Type,
  serverRecordsByLiteralReference: HashMap.HashMap<string, FhirResourceWithId>,
  { records, externalReferences }: SearchResults
): Answers => ({
  candidateAnswers: Arr.zipWith(
    candidateQueries,
    records,
    ({ derivedLiteralReference }, searchResult) =>
      CandidateAnswers.makeRecordAnswer({
        searchResult,
        serverRecordUnderDerivedId: Option.flatMap(derivedLiteralReference, (literalReference) =>
          HashMap.get(serverRecordsByLiteralReference, literalReference)
        ),
      })
  ),
  externalReferenceAnswers: externalReferences.map(
    ResourceMatch.resourcesFoundExactlyByIdentifierOf
  ),
})

/**
 * The answers to `candidateQueries` and `externalReferenceQueries` from the
 * FHIR server: the search result of every search ({@link search}) and the
 * server record under every derived literal reference
 * ({@link readServerRecordsByLiteralReference}), the two sent at once, since
 * neither needs the other's answer, then read as one answer per query
 * ({@link answersOf}).
 *
 * @returns One answer per query, in the queries' order; fails when any
 *   search or read fails, since a failed search is not "no match"
 *
 * @remarks
 * The search and its grading are `ResourceMatch.search`'s own: exact matches by
 * identifier, else fuzzy matches by name for a Patient or a Practitioner.
 * An external reference's answer is its exact matches; its query carries no
 * resource, so it has no fuzzy match.
 */
const findCandidatesOnServer: FindCandidates<
  FindCandidatesFailure,
  FhirR4ResourcesHttpApiClient
> = (candidateQueries, externalReferenceQueries) =>
  Effect.all(
    {
      searchResults: search(candidateQueries, externalReferenceQueries),
      serverRecordsByLiteralReference: readServerRecordsByLiteralReference(
        CandidateQueries.derivedLiteralReferencesOf(candidateQueries)
      ),
    },
    { concurrency: 'unbounded' }
  ).pipe(
    Effect.map(({ searchResults, serverRecordsByLiteralReference }) =>
      answersOf(candidateQueries, serverRecordsByLiteralReference, searchResults)
    )
  )

export { findCandidatesOnServer, noServer }
export type { Answers, FindCandidates, FindCandidatesFailure }
