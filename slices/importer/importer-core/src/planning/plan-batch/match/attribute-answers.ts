/**
 * Attribute the answers: each of a matcher's answers given to the record or
 * the external reference whose query it answers.
 *
 * @packageDocumentation
 */
import { Array as Arr, Effect } from 'effect'

import { MatchedExternalReference, MatchedRecord } from '../../../domain/index.ts'
import type * as MatchAnswers from './match-answers.ts'
import type * as MatchQueries from './match-queries.ts'
import * as MatchedRecords from './matched-records.ts'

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
        `The matcher gave the wrong number of answers to the ${listName} queries: ${queriesOfList.length} asked, ${answersOfList.length} answered`
      )

/**
 * The matched records of `queries` from a matcher's `answers`: each record
 * beside its answer's candidates, the server record under its derived id
 * and its id if saved as new (`MatchedRecord.make`), each external reference
 * beside its answer's candidates.
 *
 * @param mintId - Draws the id of each record a server record sits under
 *   the provisional id of, in plan order; `randomResourceId` outside tests
 * @param queries - What was asked (`buildMatchQueries`)
 * @param answers - What the matcher found, one answer per query, in the
 *   queries' order
 * @returns The matched records; dies when a matcher gives more or fewer
 *   answers than its queries, for the records or for the external
 *   references, since only a matcher with a mistake in it does
 */
const attributeAnswers = (
  mintId: () => string,
  queries: MatchQueries.Type,
  answers: MatchAnswers.Type
): Effect.Effect<MatchedRecords.Type> =>
  Effect.all({
    records: attributeInOrder(
      'record',
      queries.records,
      answers.records,
      ({ record }, { candidates, serverRecordUnderDerivedId }) =>
        MatchedRecord.make(mintId, { record, candidates, serverRecordUnderDerivedId })
    ),
    externalReferences: attributeInOrder(
      'external reference',
      queries.externalReferences,
      answers.externalReferences,
      ({ externalReference }, candidates) =>
        MatchedExternalReference.make({ externalReference, candidates })
    ),
  }).pipe(Effect.map(MatchedRecords.make))

export { attributeAnswers }
