/**
 * Build the candidate queries: the first part of Find candidates, what to ask the server
 * about an import's records.
 *
 * @packageDocumentation
 */
import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'

import { IncomingRecord, IncomingResource } from '../../../domain/index.ts'
import * as CandidateQueries from './candidate-queries.ts'

/**
 * The queries of `records`: for each, a search by its resource
 * (`IncomingResource.resourceOf`) and the read of its derived provisional id
 * (`IncomingRecord.literalReferenceIfDerived`).
 *
 * @param records - The import's records, in plan order
 */
const buildCandidateQueries = (records: readonly IncomingRecord.Type[]): CandidateQueries.Type =>
  records.map((record) =>
    CandidateQueries.makeRecordQuery({
      record,
      search: MatchQuery.fromResource(IncomingResource.resourceOf(record)),
      derivedLiteralReference: IncomingRecord.literalReferenceIfDerived(record),
    })
  )

export { buildCandidateQueries }
