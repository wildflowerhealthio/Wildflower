/**
 * Records with candidates: what Find candidates gives for a whole import,
 * every incoming record beside what the server holds of it.
 *
 * @packageDocumentation
 */
import { RecordWithCandidates, type IncomingRecord } from '../../../domain/index.ts'

/** One record with candidates per incoming record, in plan order. */
type Type = readonly RecordWithCandidates.Type[]

/** `records` with nothing found for any of them. */
const nothingFound = (records: readonly IncomingRecord.Type[]): Type =>
  records.map(RecordWithCandidates.nothingFound)

export { nothingFound }
export type { Type }
