/**
 * Find candidates: an import's record queries answered, once, for the
 * plan's suggestions, by the server or by no server at all.
 *
 * @packageDocumentation
 */
import {
  type BatchReadFailure,
  type BatchSubmitFailure,
  type FhirR4ResourcesHttpApiClient,
  readInBatch,
  ResourceMatch,
} from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, HashMap, Option } from 'effect'

import * as CandidateAnswers from './candidate-answers.ts'
import * as CandidateQueries from './candidate-queries.ts'
import {
  namingStoredRecordUnreadable,
  type StoredRecordUnreadable,
} from './stored-record-unreadable.ts'

/**
 * How an import finds what the server holds of its records: given their
 * queries, one answer per query, in the queries' order
 * ({@link findCandidatesOnServer}, or {@link nothingFound}).
 *
 * @remarks
 * It never sees the records themselves: `planImport` builds the queries and
 * assigns each answer to the record that asked it (`assignCandidateAnswers`),
 * and grades what was found (`gradeCandidatesOfImport`).
 */
type Type<out E, out R> = (
  candidateQueries: CandidateQueries.Type
) => Effect.Effect<CandidateAnswers.Type, E, R>

/** Nothing is found for any query, and nothing is sent: an import with no server. */
const nothingFound: Type<never, never> = (candidateQueries) =>
  Effect.succeed(CandidateAnswers.nothingFound(candidateQueries))

/**
 * What finding candidates on the server can fail with: any failed search or
 * read, or a stored record a search or a read answered with that the client
 * cannot read. A failed search is not "no match".
 */
type Failure =
  | ResourceMatch.Failure
  | BatchSubmitFailure
  | BatchReadFailure
  | StoredRecordUnreadable

/** The search results of `candidateQueries`, from one `ResourceMatch.search` over them, every grade. */
const search = (
  candidateQueries: CandidateQueries.Type
): Effect.Effect<
  readonly ResourceMatch.SearchResult[],
  ResourceMatch.Failure,
  FhirR4ResourcesHttpApiClient
> =>
  ResourceMatch.search(
    candidateQueries.map((query) => query.search),
    { onlyCertainMatches: false }
  )

/**
 * The server records under `literalReferences`, each by the literal
 * reference read, from one batch of reads (`readInBatch`), whose answers
 * are at their reads' positions. A literal reference the server holds
 * nothing under has no entry.
 */
const readServerRecordsByLiteralReference = (
  literalReferences: readonly string[]
): Effect.Effect<
  HashMap.HashMap<string, FhirResourceWithId>,
  BatchSubmitFailure | BatchReadFailure,
  FhirR4ResourcesHttpApiClient
> =>
  readInBatch(literalReferences).pipe(
    Effect.map((serverRecordsIfStored) =>
      Arr.zipWith(
        literalReferences,
        serverRecordsIfStored,
        (literalReference, serverRecordIfStored) =>
          Option.map(
            serverRecordIfStored,
            (serverRecord) => [literalReference, serverRecord] as const
          )
      )
    ),
    Effect.map(Arr.getSomes),
    Effect.map(HashMap.fromIterable)
  )

/**
 * The answers to `candidateQueries` from what the server gave: each from its
 * search result and the server record under its derived literal reference.
 *
 * @returns One answer per query, in the queries' order
 */
const answersOf = (
  candidateQueries: CandidateQueries.Type,
  serverRecordsByLiteralReference: HashMap.HashMap<string, FhirResourceWithId>,
  searchResults: readonly ResourceMatch.SearchResult[]
): CandidateAnswers.Type =>
  Arr.zipWith(candidateQueries, searchResults, ({ derivedLiteralReference }, searchResult) =>
    CandidateAnswers.makeRecordAnswer({
      searchResult,
      serverRecordUnderDerivedId: Option.flatMap(derivedLiteralReference, (literalReference) =>
        HashMap.get(serverRecordsByLiteralReference, literalReference)
      ),
    })
  )

/**
 * The answers to `candidateQueries` from the FHIR server: the search result
 * of every search ({@link search}) and the server record under every derived
 * literal reference ({@link readServerRecordsByLiteralReference}), the two
 * sent at once, since neither needs the other's answer, then read as one
 * answer per query ({@link answersOf}).
 *
 * @returns One answer per query, in the queries' order; fails when any
 *   search or read fails, since a failed search is not "no match", and
 *   names a stored record it answered with that the client cannot read
 *   (`StoredRecordUnreadable`), since that record may be a match
 *
 * @remarks
 * The search and its grading are `ResourceMatch.search`'s own: exact matches by
 * identifier, and fuzzy matches by name for a Patient or a Practitioner none
 * of them may be.
 */
const findCandidatesOnServer: Type<Failure, FhirR4ResourcesHttpApiClient> = (candidateQueries) =>
  Effect.all(
    {
      searchResults: search(candidateQueries),
      serverRecordsByLiteralReference: readServerRecordsByLiteralReference(
        CandidateQueries.derivedLiteralReferencesOf(candidateQueries)
      ),
    },
    { concurrency: 'unbounded' }
  ).pipe(
    Effect.map(({ searchResults, serverRecordsByLiteralReference }) =>
      answersOf(candidateQueries, serverRecordsByLiteralReference, searchResults)
    ),
    namingStoredRecordUnreadable
  )

export { findCandidatesOnServer, nothingFound }
export type { Failure, Type }
