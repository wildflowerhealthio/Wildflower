/**
 * Records with candidates: what Find candidates gives for a whole import, every incoming
 * record and every external reference beside what the server holds of it.
 *
 * @packageDocumentation
 */
import type { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'

import {
  ExternalReferenceMatches,
  RecordWithCandidates,
  type IncomingRecord,
} from '../../../domain/index.ts'

/**
 * One record with candidates per incoming record, in plan order, and the
 * matches of each external reference (`RecordReferences.Type`'s
 * `external`), in its order.
 */
interface Type {
  readonly records: readonly RecordWithCandidates.Type[]
  readonly externalReferenceMatches: ExternalReferenceMatches.Type
}

/** The `records` with their candidates, one for each record of an import, beside the `externalReferenceMatches`. */
const make = ({ records, externalReferenceMatches }: Type): Type => ({
  records,
  externalReferenceMatches,
})

/** `records` and `externalReferences` with nothing found for any of them. */
const nothingFound = (
  records: readonly IncomingRecord.Type[],
  externalReferences: readonly LogicalReference.Type[]
): Type =>
  make({
    records: records.map(RecordWithCandidates.nothingFound),
    externalReferenceMatches: ExternalReferenceMatches.fromEntries(
      externalReferences.map((externalReference) => [externalReference, []])
    ),
  })

export { make, nothingFound }
export type { Type }
