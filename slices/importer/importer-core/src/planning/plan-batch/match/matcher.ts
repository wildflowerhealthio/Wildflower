/**
 * Match: an import's records and its external references matched against
 * the server, once, for the plan's suggestions, or against no server at all.
 *
 * @packageDocumentation
 */
import { randomResourceId } from '@wildflowerhealthio/fhir-r4-adoption'
import type { FhirR4ResourcesHttpApiClient } from '@wildflowerhealthio/fhir-r4/clients'
import type { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Effect } from 'effect'

import type * as IncomingRecord from '../../../domain/records/incoming-record.ts'
import { askServer, type MatchFailure } from './ask-server.ts'
import { attributeAnswers } from './attribute-answers.ts'
import { buildMatchQueries } from './build-match-queries.ts'
import * as MatchedRecords from './matched-records.ts'

/**
 * How an import finds what the server holds of its records and of its
 * external references (`RecordReferences.Type`'s `external`):
 * {@link matchAgainstServer}, or {@link noServer}.
 */
type Matcher<out E, out R> = (
  records: readonly IncomingRecord.Type[],
  externalReferences: readonly LogicalReference.Type[]
) => Effect.Effect<MatchedRecords.Type, E, R>

/** There is no server: every record and every external reference has nothing found, and nothing is sent. */
const noServer: Matcher<never, never> = (records, externalReferences) =>
  Effect.succeed(MatchedRecords.unmatched(records, externalReferences))

/**
 * `records` and `externalReferences` matched against the FHIR server, in
 * three parts: the queries built (`buildMatchQueries`), the server asked
 * (`askServer`: the searches and the reads of derived ids at once, graded by
 * `fhir-r4`'s `ResourceMatch.findCandidates`), and each answer given to the
 * record or reference that asked it (`attributeAnswers`). A record a server
 * record sits under the provisional id of is given a random id if saved as
 * new (`randomResourceId`).
 *
 * @param records - The import's records, in plan order
 * @param externalReferences - The references that point outside the import
 *   (`RecordReferences.Type`'s `external`)
 * @returns One matched record per record and one matched external reference
 *   per external reference; fails when any search or read fails, since a
 *   failed search is not "no match"
 */
const matchAgainstServer: Matcher<MatchFailure, FhirR4ResourcesHttpApiClient> = (
  records,
  externalReferences
) => {
  const queries = buildMatchQueries(records, externalReferences)
  return Effect.map(askServer(queries), (answers) =>
    attributeAnswers(randomResourceId, queries, answers)
  )
}

export { matchAgainstServer, noServer }
export type { Matcher }
