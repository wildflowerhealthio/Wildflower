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
import {
  ambiguousIdentifiersAmong,
  identifierOwnersOf,
  locateReferences,
  ownedIdentifiersAmong,
} from './locate-references.ts'
import { settleMedicationDispenseSubjects } from './settle-medication-dispense-subjects.ts'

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
 * import says it is for ({@link settleMedicationDispenseSubjects}), and the
 * references are read off the records alone.
 *
 * SKETCH (#1470). Nothing in this function changes: file-set records with
 * equal keys still become one, and equal keys now say only that they are
 * copies of one source record (`RecordKey.Type`).
 *
 * The record key index made here is the import's only one, made once per read
 * and passed on to the plan in the record references
 * (`RecordReferences.Type`'s `recordKeyIndex`). It is made before the fills'
 * subjects are settled, since finding a fill's prescription reads it, and it
 * still holds after: no record is named by its `subject`.
 */
const groupFileSetRecords = (fileSetRecords: readonly FileSetRecord.Type[]): Grouped => {
  /** The records with each fill's `subject` still as its prevailing copy states it. */
  const recordsWithSubjectsAsStated = IncomingRecord.incomingRecordsOf(fileSetRecords)
  const identifierOwners = identifierOwnersOf(recordsWithSubjectsAsStated)
  const recordKeyIndex = RecordKeyIndex.make(
    recordsWithSubjectsAsStated,
    ownedIdentifiersAmong(identifierOwners),
    ambiguousIdentifiersAmong(identifierOwners)
  )
  const records = settleMedicationDispenseSubjects(
    recordKeyIndex,
    fileSetRecords,
    recordsWithSubjectsAsStated
  )
  return {
    records,
    recordReferences: locateReferences(identifierOwners, recordKeyIndex, records),
  }
}

export { groupFileSetRecords }
