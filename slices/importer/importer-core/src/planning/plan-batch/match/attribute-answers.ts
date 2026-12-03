/**
 * Attribute the answers: the third part of Match, each of the server's
 * answers given to the record or the external reference that asked it.
 *
 * @packageDocumentation
 */
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Option } from 'effect'

import * as MatchedExternalReference from '../../../domain/matches/matched-external-reference.ts'
import * as MatchedRecord from '../../../domain/matches/matched-record.ts'
import type { ServerAnswers } from './ask-server.ts'
import type * as MatchQueries from './match-queries.ts'
import * as MatchedRecords from './matched-records.ts'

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
 * The matched records of `queries` from the server's `answers`: each record
 * beside its search's candidates, what the read of its derived id found and
 * its id if saved as new (`MatchedRecord.make`), each external reference
 * beside its search's candidates.
 *
 * @param mintId - Draws the id of each record a server record sits under
 *   the provisional id of, in plan order; `randomResourceId` outside tests
 * @param queries - What was asked (`buildMatchQueries`)
 * @param answers - The server's answers, one per search
 *   (`MatchQueries.searchesOf`) and one per read
 *   (`MatchQueries.derivedIdReadsOf`), each in the order it was asked, as
 *   `ResourceMatch.findCandidates` and `readInBatch` give them (`askServer`)
 *
 * @remarks
 * The searches were asked records first, so their answers split at the
 * number of records. The reads were asked only for the records with a
 * derived id, in record order, so each such record takes the next.
 */
const attributeAnswers = (
  mintId: () => string,
  queries: MatchQueries.Type,
  answers: ServerAnswers
): MatchedRecords.Type => {
  const [candidatesOfRecords, candidatesOfExternalReferences] = Arr.splitAt(
    answers.candidates,
    queries.records.length
  )
  const [, serverRecordsUnderDerivedIds] = Arr.mapAccum(
    queries.records.map(({ derivedIdRead }) => derivedIdRead),
    answers.serverRecordsUnderDerivedIds,
    takeUnderDerivedId
  )
  return MatchedRecords.make({
    records: Arr.zipWith(
      queries.records,
      Arr.zip(candidatesOfRecords, serverRecordsUnderDerivedIds),
      ({ record }, [candidates, serverRecordUnderDerivedId]) =>
        MatchedRecord.make(mintId, { record, candidates, serverRecordUnderDerivedId })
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
