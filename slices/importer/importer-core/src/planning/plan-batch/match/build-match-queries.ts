/**
 * Build the match queries: the first part of Match, what to ask the server
 * about an import's records and its external references.
 *
 * @packageDocumentation
 */
import { MatchQuery } from '@wildflowerhealthio/fhir-r4/clients'
import type { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'

import * as IncomingRecord from '../../../domain/records/incoming-record.ts'
import * as MatchQueries from './match-queries.ts'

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
const buildMatchQueries = (
  records: readonly IncomingRecord.Type[],
  externalReferences: readonly LogicalReference.Type[]
): MatchQueries.Type =>
  MatchQueries.make({
    records: records.map((record) =>
      MatchQueries.makeRecordQuery({
        record,
        search: MatchQuery.fromResource(IncomingRecord.resourceOf(record)),
        derivedIdRead: IncomingRecord.literalReferenceIfDerived(record),
      })
    ),
    externalReferences: externalReferences.map((externalReference) =>
      MatchQueries.makeExternalReferenceQuery({
        externalReference,
        search: MatchQuery.fromLogicalReference(externalReference),
      })
    ),
  })

export { buildMatchQueries }
