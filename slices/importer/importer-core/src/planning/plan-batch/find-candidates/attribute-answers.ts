/**
 * Attribute the answers: each answer of Find candidates given to the record
 * whose query it answers, and each answer of External reference lookups to
 * the external reference whose query it answers.
 *
 * @packageDocumentation
 */
import { Array as Arr, Effect } from 'effect'

import { ExternalReferenceExactMatches, RecordWithCandidates } from '../../../domain/index.ts'
import type * as CandidateAnswers from './candidate-answers.ts'
import type * as CandidateQueries from './candidate-queries.ts'
import type * as ExternalReferenceLookups from './external-reference-lookups.ts'
import type * as RecordsWithCandidates from './records-with-candidates.ts'

/**
 * Each of `queries` beside the answer at its position by `attribute`,
 * in order; dies, naming `lookupName` and the two counts, when there are not
 * as many answers as queries.
 */
const attributeInOrder = <Query, Answer, Matched>(
  lookupName: string,
  queries: readonly Query[],
  answers: readonly Answer[],
  attribute: (query: Query, answer: Answer) => Matched
): Effect.Effect<readonly Matched[]> =>
  queries.length === answers.length
    ? Effect.sync(() => Arr.zipWith(queries, answers, attribute))
    : Effect.dieMessage(
        `${lookupName} gave the wrong number of answers to its queries: ${queries.length} asked, ${answers.length} answered`
      )

/**
 * The records with candidates of `candidateQueries` from `answers`: each
 * record beside its search result, the server record under its derived id
 * and its id if saved as new (`RecordWithCandidates.make`).
 *
 * @param mintId - Draws the id of each record a server record sits under
 *   the provisional id of, in plan order; `randomResourceId` outside tests
 * @param candidateQueries - What was asked about the records (`buildCandidateQueries`)
 * @param answers - What the `FindCandidates.Type` found, one answer per query, in the
 *   queries' order
 * @returns The records with candidates; dies when the `FindCandidates.Type` gives more
 *   or fewer answers than queries, since only one with a mistake in it does
 */
const attributeCandidateAnswers = (
  mintId: () => string,
  candidateQueries: CandidateQueries.Type,
  answers: CandidateAnswers.Type
): Effect.Effect<RecordsWithCandidates.Type> =>
  attributeInOrder(
    'Find candidates',
    candidateQueries,
    answers,
    ({ record }, { searchResult, serverRecordUnderDerivedId }) =>
      RecordWithCandidates.make(mintId, { record, searchResult, serverRecordUnderDerivedId })
  )

/**
 * The exact matches of each external reference of `queries` from `answers`:
 * each beside the resources found exactly for it.
 *
 * @param queries - What was asked about the external references (`ExternalReferenceLookups.queryOf`)
 * @param answers - What the `ExternalReferenceLookups.Type` found, one answer per query,
 *   in the queries' order
 * @returns The exact matches; dies when the `ExternalReferenceLookups.Type` gives more
 *   or fewer answers than queries, since only one with a mistake in it does
 */
const attributeExternalReferenceAnswers = (
  queries: readonly ExternalReferenceLookups.Query[],
  answers: readonly ExternalReferenceLookups.Answer[]
): Effect.Effect<ExternalReferenceExactMatches.Type> =>
  attributeInOrder(
    'External reference lookups',
    queries,
    answers,
    ({ externalReference }, resourcesFoundExactlyByIdentifier) =>
      [externalReference, resourcesFoundExactlyByIdentifier] as const
  ).pipe(Effect.map(ExternalReferenceExactMatches.fromEntries))

export { attributeCandidateAnswers, attributeExternalReferenceAnswers }
