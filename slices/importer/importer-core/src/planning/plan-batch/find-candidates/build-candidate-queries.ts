/**
 * Build the candidate queries: the first part of Find candidates, what to ask the server
 * about an import's records and its external references.
 *
 * @packageDocumentation
 */
import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import type { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'

import { IncomingRecord } from '../../../domain/index.ts'
import * as CandidateQueries from './candidate-queries.ts'

/**
 * The queries of `records` and `externalReferences`: for each record, a
 * search by its resource (`IncomingRecord.resourceOf`) and the read of its
 * derived provisional id (`IncomingRecord.literalReferenceIfDerived`); for
 * each external reference, a search for its target
 * (`MatchQuery.fromLogicalReference`).
 *
 * @param records - The import's records, in plan order
 * @param externalReferences - The references that point outside the import
 *   (`RecordReferences.Type`'s `external`)
 */
const buildCandidateQueries = (
  records: readonly IncomingRecord.Type[],
  externalReferences: readonly LogicalReference.Type[]
): CandidateQueries.Type =>
  CandidateQueries.make({
    records: records.map((record) =>
      CandidateQueries.makeRecordQuery({
        record,
        search: MatchQuery.fromResource(IncomingRecord.resourceOf(record)),
        derivedLiteralReference: IncomingRecord.literalReferenceIfDerived(record),
      })
    ),
    externalReferences: externalReferences.map((externalReference) =>
      CandidateQueries.makeExternalReferenceQuery({
        externalReference,
        search: MatchQuery.fromLogicalReference(externalReference),
      })
    ),
  })

export { buildCandidateQueries }
