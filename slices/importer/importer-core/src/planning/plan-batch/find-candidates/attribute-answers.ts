/**
 * Attribute the answers: each of a `FindCandidates.Type`'s answers given to the record or
 * the external reference whose query it answers.
 *
 * @packageDocumentation
 */
import { Array as Arr, Effect } from 'effect'

import { ExternalReferenceExactMatches, RecordWithCandidates } from '../../../domain/index.ts'
import type * as CandidateQueries from './candidate-queries.ts'
import type * as ExternalReferenceLookups from './external-reference-lookups.ts'
import type * as FindCandidates from './find-candidates.ts'
import * as RecordsWithCandidates from './records-with-candidates.ts'

/**
 * Each of `queriesOfList` beside the answer at its position by `attribute`,
 * in order; dies, naming `listName` and the two counts, when there are not as
 * many answers as queries.
 */
const attributeInOrder = <Query, Answer, Matched>(
  listName: string,
  queriesOfList: readonly Query[],
  answersOfList: readonly Answer[],
  attribute: (query: Query, answer: Answer) => Matched
): Effect.Effect<readonly Matched[]> =>
  queriesOfList.length === answersOfList.length
    ? Effect.sync(() => Arr.zipWith(queriesOfList, answersOfList, attribute))
    : Effect.dieMessage(
        `Find candidates gave the wrong number of answers to the ${listName} queries: ${queriesOfList.length} asked, ${answersOfList.length} answered`
      )

/**
 * The records with candidates of the queries from a `FindCandidates.Type`'s `answers`: each record
 * beside its search result, the server record under its derived id
 * and its id if saved as new (`RecordWithCandidates.make`), each external reference
 * beside the resources found exactly for it.
 *
 * @param mintId - Draws the id of each record a server record sits under
 *   the provisional id of, in plan order; `randomResourceId` outside tests
 * @param candidateQueries - What was asked about the records (`buildCandidateQueries`)
 * @param externalReferenceQueries - What was asked about the external references
 * @param answers - What the `FindCandidates.Type` found, one answer per query, in the
 *   queries' order
 * @returns The records with candidates; dies when a `FindCandidates.Type` gives more or fewer
 *   answers than its queries, for the records or for the external
 *   references, since only a `FindCandidates.Type` with a mistake in it does
 */
const attributeAnswers = (
  mintId: () => string,
  candidateQueries: CandidateQueries.Type,
  externalReferenceQueries: readonly ExternalReferenceLookups.Query[],
  answers: FindCandidates.Answers
): Effect.Effect<RecordsWithCandidates.Type> =>
  Effect.all({
    records: attributeInOrder(
      'record',
      candidateQueries,
      answers.candidateAnswers,
      ({ record }, { searchResult, serverRecordUnderDerivedId }) =>
        RecordWithCandidates.make(mintId, { record, searchResult, serverRecordUnderDerivedId })
    ),
    externalReferenceExactMatches: attributeInOrder(
      'external reference',
      externalReferenceQueries,
      answers.externalReferenceAnswers,
      ({ externalReference }, resourcesFoundExactlyByIdentifier) =>
        [externalReference, resourcesFoundExactlyByIdentifier] as const
    ).pipe(Effect.map(ExternalReferenceExactMatches.fromEntries)),
  }).pipe(Effect.map(RecordsWithCandidates.make))

export { attributeAnswers }
