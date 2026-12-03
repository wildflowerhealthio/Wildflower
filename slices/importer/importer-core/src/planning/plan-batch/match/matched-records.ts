/**
 * Matched records: what Match gives for a whole import, every incoming
 * record and every external reference beside what the server holds of it.
 *
 * @packageDocumentation
 */
import type { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'

import * as MatchedExternalReference from '../../../domain/matches/matched-external-reference.ts'
import * as MatchedRecord from '../../../domain/matches/matched-record.ts'
import type * as IncomingRecord from '../../../domain/records/incoming-record.ts'

/**
 * One matched record per incoming record, in plan order, and one matched
 * external reference per external reference (`RecordReferences.Type`'s
 * `external`), in its order.
 */
interface Type {
  readonly records: readonly MatchedRecord.Type[]
  readonly externalReferences: readonly MatchedExternalReference.Type[]
}

/** The matched `records` and `externalReferences`, one for each record and each external reference of an import. */
const make = ({ records, externalReferences }: Type): Type => ({ records, externalReferences })

/** `records` and `externalReferences` with nothing found for any of them. */
const unmatched = (
  records: readonly IncomingRecord.Type[],
  externalReferences: readonly LogicalReference.Type[]
): Type =>
  make({
    records: records.map(MatchedRecord.unmatched),
    externalReferences: externalReferences.map(MatchedExternalReference.unmatched),
  })

export { make, unmatched }
export type { Type }
