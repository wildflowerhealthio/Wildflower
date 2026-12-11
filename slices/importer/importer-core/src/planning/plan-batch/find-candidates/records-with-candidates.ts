/**
 * Records with candidates: what Find candidates gives for a whole import, every incoming
 * record and every external reference beside what the server holds of it.
 *
 * @packageDocumentation
 */
import type { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'

import {
  ExternalReferenceCandidates,
  RecordWithCandidates,
  type IncomingRecord,
} from '../../../domain/index.ts'

/**
 * One record with candidates per incoming record, in plan order, and the
 * candidates of each external reference (`RecordReferences.Type`'s
 * `external`), in its order.
 */
interface Type {
  readonly records: readonly RecordWithCandidates.Type[]
  readonly externalReferences: ExternalReferenceCandidates.Type
}

/** The `records` with their candidates, one for each record of an import, beside the candidates of its `externalReferences`. */
const make = ({ records, externalReferences }: Type): Type => ({ records, externalReferences })

/** `records` and `externalReferences` with nothing found for any of them. */
const nothingFound = (
  records: readonly IncomingRecord.Type[],
  externalReferences: readonly LogicalReference.Type[]
): Type =>
  make({
    records: records.map(RecordWithCandidates.nothingFound),
    externalReferences: ExternalReferenceCandidates.fromEntries(
      externalReferences.map((externalReference) => [externalReference, []])
    ),
  })

export { make, nothingFound }
export type { Type }
