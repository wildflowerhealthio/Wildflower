/**
 * Records with candidates: what Find candidates gives for a whole import, every incoming
 * record and every external reference beside what the server holds of it.
 *
 * @packageDocumentation
 */
import type { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'

import {
  ExternalReferenceWithCandidates,
  RecordWithCandidates,
  type IncomingRecord,
} from '../../../domain/index.ts'

/**
 * One record with candidates per incoming record, in plan order, and one external
 * reference with candidates per external reference (`RecordReferences.Type`'s
 * `external`), in its order.
 */
interface Type {
  readonly records: readonly RecordWithCandidates.Type[]
  readonly externalReferences: readonly ExternalReferenceWithCandidates.Type[]
}

/** The `records` and `externalReferences` with their candidates, one for each record and each external reference of an import. */
const make = ({ records, externalReferences }: Type): Type => ({ records, externalReferences })

/** `records` and `externalReferences` with nothing found for any of them. */
const nothingFound = (
  records: readonly IncomingRecord.Type[],
  externalReferences: readonly LogicalReference.Type[]
): Type =>
  make({
    records: records.map(RecordWithCandidates.nothingFound),
    externalReferences: externalReferences.map(ExternalReferenceWithCandidates.nothingFound),
  })

export { make, nothingFound }
export type { Type }
