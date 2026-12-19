/**
 * Group: an import's file-set records made into its incoming records, and
 * the references between those records found.
 *
 * @packageDocumentation
 */
import { IncomingRecord, type FileSetRecord, type RecordReferences } from '../../domain/index.ts'
import { locateReferences } from './locate-references.ts'

/** An import's records, in plan order, beside the references between them. */
interface Grouped {
  readonly records: readonly IncomingRecord.Type[]
  readonly recordReferences: RecordReferences.Type
}

/**
 * The records `fileSetRecords` are, and what those records say of each
 * other by their references ({@link locateReferences}).
 *
 * @param fileSetRecords - Every file-set record of the import, in plan order
 * @returns Each record where its first file-set record is
 *
 * @remarks
 * File-set records with equal keys become one incoming record
 * (`IncomingRecord.incomingRecordsOf`), and the references are read off
 * the records alone.
 */
const groupFileSetRecords = (fileSetRecords: readonly FileSetRecord.Type[]): Grouped => {
  const records = IncomingRecord.incomingRecordsOf(fileSetRecords)
  return { records, recordReferences: locateReferences(records) }
}

export { groupFileSetRecords }
