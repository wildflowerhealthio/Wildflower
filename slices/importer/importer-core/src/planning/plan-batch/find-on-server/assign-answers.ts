/**
 * Assign the answers: each answer of Find candidates to the record whose
 * query it answers, and each answer of Find external reference targets to
 * the external reference whose query it answers.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect } from 'effect'

import { LogicalReferenceMap, RecordWithCandidates } from '../../../domain/index.ts'
import type * as CandidateAnswers from './candidate-answers.ts'
import type * as CandidateQueries from './candidate-queries.ts'
import type * as ExternalReferenceTargetAnswers from './external-reference-target-answers.ts'
import type * as ExternalReferenceTargetQueries from './external-reference-target-queries.ts'

/**
 * Each of `queries` beside the answer at its position by `assign`,
 * in order; dies, naming `finderName` and the two counts, when there are not
 * as many answers as queries.
 */
const assignInOrder = <Query, Answer, Assigned>(
  finderName: string,
  queries: readonly Query[],
  answers: readonly Answer[],
  assign: (query: Query, answer: Answer) => Assigned
): Effect.Effect<readonly Assigned[]> =>
  queries.length === answers.length
    ? Effect.sync(() => Arr.zipWith(queries, answers, assign))
    : Effect.dieMessage(
        `${finderName} gave the wrong number of answers to its queries: ${queries.length} asked, ${answers.length} answered`
      )

/**
 * What was found for each record of `candidateQueries` from `answers`: each
 * record beside its search result and the server record under its derived
 * id (`RecordWithCandidates.Type`), in plan order.
 *
 * @param candidateQueries - What was asked about the records (`buildCandidateQueries`)
 * @param answers - What the `FindCandidates.Type` found, one answer per query, in the
 *   queries' order
 * @returns What was found for each record; dies when the `FindCandidates.Type` gives more
 *   or fewer answers than queries, since only one with a mistake in it does
 */
const assignCandidateAnswers = (
  candidateQueries: CandidateQueries.Type,
  answers: CandidateAnswers.Type
): Effect.Effect<readonly RecordWithCandidates.Type[]> =>
  assignInOrder(
    'Find candidates',
    candidateQueries,
    answers,
    ({ record }, { searchResult, serverRecordUnderDerivedId }) =>
      RecordWithCandidates.make({ record, searchResult, serverRecordUnderDerivedId })
  )

/**
 * The targets found for the external references of
 * `externalReferenceTargetQueries` from `answers`: each reference beside the
 * resources found for its target, by identifier.
 *
 * @param externalReferenceTargetQueries - What was asked about the external
 *   references (`buildExternalReferenceTargetQueries`)
 * @param answers - What the `FindExternalReferenceTargets.Type` found, one
 *   answer per query, in the queries' order
 * @returns The targets found; dies when the `FindExternalReferenceTargets.Type`
 *   gives more or fewer answers than queries, since only one with a mistake in
 *   it does
 */
const assignExternalReferenceTargetAnswers = (
  externalReferenceTargetQueries: ExternalReferenceTargetQueries.Type,
  answers: ExternalReferenceTargetAnswers.Type
): Effect.Effect<LogicalReferenceMap.Type<readonly FhirResourceWithId[]>> =>
  assignInOrder(
    'Find external reference targets',
    externalReferenceTargetQueries,
    answers,
    ({ externalReference }, resourcesFoundByIdentifier) =>
      [externalReference, resourcesFoundByIdentifier] as const
  ).pipe(Effect.map(LogicalReferenceMap.fromEntries))

export { assignCandidateAnswers, assignExternalReferenceTargetAnswers }
