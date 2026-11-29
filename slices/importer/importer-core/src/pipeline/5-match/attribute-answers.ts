/**
 * Attribute the answers: the third part of Match, each of the server's
 * answers given to the record or the external reference that asked it.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Option } from 'effect'

import type { ServerAnswers } from './ask-server.ts'
import * as MatchQueries from './match-queries.ts'
import * as MatchedExternalReference from './matched-external-reference.ts'
import * as MatchedRecord from './matched-record.ts'
import * as MatchedRecords from './matched-records.ts'

/**
 * What the read of a record's derived id (`derivedIdRead`) found, taken from
 * the front of the reads not yet given, and the reads left: nothing, and
 * every read left, when it has no derived id.
 *
 * @throws When a record with a derived id finds no read left, which
 *   {@link attributeAnswers}' count of the reads rules out
 */
const takeUnderDerivedId = (
  readsLeft: readonly Option.Option<FhirResourceWithId>[],
  derivedIdRead: Option.Option<string>
): [readonly Option.Option<FhirResourceWithId>[], Option.Option<FhirResourceWithId>] =>
  Option.isSome(derivedIdRead)
    ? [
        Arr.drop(readsLeft, 1),
        Option.getOrThrowWith(
          Arr.head(readsLeft),
          () => new Error('A record with a derived id was left with no read answer')
        ),
      ]
    : [readsLeft, Option.none()]

/**
 * `answers` when they are `asked` many, one per question.
 *
 * @throws When they are more or fewer: each question has exactly one
 *   answer, so a list of another length is a defect, not "nothing found".
 */
const onePerQuestion = <A>(answers: readonly A[], asked: number, questions: string): readonly A[] =>
  Option.getOrThrowWith(
    Option.liftPredicate(answers, (given) => given.length === asked),
    () => new Error(`Match asked ${asked} ${questions} and got ${answers.length} answers`)
  )

/**
 * The matched records of `queries` from the server's `answers`: each record
 * beside its search's candidates and what the read of its derived id found,
 * each external reference beside its search's candidates.
 *
 * @param queries - What was asked (`buildMatchQueries`)
 * @param answers - The server's answers, each in the order it was asked
 *   (`askServer`)
 *
 * @throws When there are not exactly as many search answers as searches
 *   (`MatchQueries.searchesOf`) or read answers as reads
 *   (`MatchQueries.derivedIdReadsOf`): a missing answer is a defect, never
 *   "nothing found", so no record or reference drops out of the matched
 *   records and none reads as nothing found
 *
 * @remarks
 * The searches were asked records first, so their answers split at the
 * number of records. The reads were asked only for the records with a
 * derived id, in record order, so each such record takes the next.
 */
const attributeAnswers = (
  queries: MatchQueries.Type,
  answers: ServerAnswers
): MatchedRecords.Type => {
  const [candidatesOfRecords, candidatesOfExternalReferences] = Arr.splitAt(
    onePerQuestion(answers.candidates, MatchQueries.searchesOf(queries).length, 'searches'),
    queries.records.length
  )
  const [, serverRecordsUnderDerivedIds] = Arr.mapAccum(
    queries.records.map(({ derivedIdRead }) => derivedIdRead),
    onePerQuestion(
      answers.serverRecordsUnderDerivedIds,
      MatchQueries.derivedIdReadsOf(queries).length,
      'derived-id reads'
    ),
    takeUnderDerivedId
  )
  return MatchedRecords.make({
    records: Arr.zipWith(
      queries.records,
      Arr.zip(candidatesOfRecords, serverRecordsUnderDerivedIds),
      ({ record }, [candidates, serverRecordUnderDerivedId]) =>
        MatchedRecord.make({ record, candidates, serverRecordUnderDerivedId })
    ),
    externalReferences: Arr.zipWith(
      queries.externalReferences,
      candidatesOfExternalReferences,
      ({ externalReference }, candidates) =>
        MatchedExternalReference.make({ externalReference, candidates })
    ),
  })
}

export { attributeAnswers }
