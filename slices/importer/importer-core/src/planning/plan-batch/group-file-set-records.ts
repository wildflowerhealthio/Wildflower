/**
 * Group: an import's file-set records made into its incoming records, and
 * the references between those records found.
 *
 * @packageDocumentation
 */
import {
  IncomingRecord,
  type FileSetRecord,
  RecordKeyIndex,
  type RecordReferences,
} from '../../domain/index.ts'
import { fileDispenses } from './file-dispenses.ts'
import { identifiedIn, locateReferences, namedAmong } from './locate-references.ts'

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
 * (`IncomingRecord.incomingRecordsOf`), each fill is put on the person the
 * import says it is for ({@link fileDispenses}), and the references are read
 * off the records alone. The record key index is made before the fills are
 * filed, and holds after: a `subject` names no record by itself.
 */
const groupFileSetRecords = (fileSetRecords: readonly FileSetRecord.Type[]): Grouped => {
  const unfiledRecords = IncomingRecord.incomingRecordsOf(fileSetRecords)
  const identified = identifiedIn(unfiledRecords)
  const recordKeyIndex = RecordKeyIndex.make(unfiledRecords, namedAmong(identified))
  const records = fileDispenses(recordKeyIndex, fileSetRecords, unfiledRecords)
  return { records, recordReferences: locateReferences(identified, recordKeyIndex, records) }
}

export { groupFileSetRecords }
