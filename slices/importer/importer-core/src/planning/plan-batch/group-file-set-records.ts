/**
 * Group: an import's file-set records made into its incoming records, and
 * the references between those records found.
 *
 * @packageDocumentation
 */
import { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashSet } from 'effect'

import {
  IncomingRecord,
  type FileSetRecord,
  RecordKeyIndex,
  type RecordReferences,
} from '../../domain/index.ts'
import {
  carriedIdentifiersAmong,
  locateReferences,
  ownedIdentifiersAmong,
  sharedIdentifiersAmong,
} from './locate-references.ts'
import { settleMedicationDispenseSubjects } from './settle-medication-dispense-subjects.ts'
import { settleSharedIdentifierReferences } from './settle-shared-identifier-references.ts'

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
 * (`IncomingRecord.incomingRecordsOf`), each reference by an identifier
 * several records share is put on the one its file set means
 * ({@link settleSharedIdentifierReferences}), each fill is put on the person
 * the import says it is for ({@link settleMedicationDispenseSubjects}), and
 * the references are read off the records alone.
 *
 * Which records carry an identifier is read off the records as decoded:
 * settling a reference changes no record's key or identifiers. The records
 * are then made again from the file-set records with their references
 * settled, unless no identifier is shared and so none was.
 *
 * The record key index made here is the import's only one, made once per read
 * and passed on to the plan in the record references
 * (`RecordReferences.Type`'s `recordKeyIndex`). It is made before the fills'
 * subjects are settled, since finding a fill's prescription reads it, and it
 * still holds after: no record is named by its `subject`.
 */
const groupFileSetRecords = (fileSetRecordsAsDecoded: readonly FileSetRecord.Type[]): Grouped => {
  const recordsAsDecoded = IncomingRecord.incomingRecordsOf(fileSetRecordsAsDecoded)
  const carriedIdentifiers = carriedIdentifiersAmong(recordsAsDecoded)
  const sharedIdentifiers = sharedIdentifiersAmong(carriedIdentifiers)
  const isAnyIdentifierShared = Arr.isNonEmptyReadonlyArray(sharedIdentifiers)
  const fileSetRecords = isAnyIdentifierShared
    ? settleSharedIdentifierReferences(sharedIdentifiers, fileSetRecordsAsDecoded)
    : fileSetRecordsAsDecoded
  /** The records with each fill's `subject` still as its prevailing copy states it. */
  const recordsWithSubjectsAsStated = isAnyIdentifierShared
    ? IncomingRecord.incomingRecordsOf(fileSetRecords)
    : recordsAsDecoded
  const recordKeyIndex = RecordKeyIndex.make(
    recordsWithSubjectsAsStated,
    ownedIdentifiersAmong(carriedIdentifiers),
    HashSet.fromIterable(
      sharedIdentifiers.map(({ logicalReference }) => LogicalReference.key(logicalReference))
    )
  )
  const records = settleMedicationDispenseSubjects(
    recordKeyIndex,
    fileSetRecords,
    recordsWithSubjectsAsStated
  )
  return {
    records,
    recordReferences: locateReferences(carriedIdentifiers, recordKeyIndex, records),
  }
}

export { groupFileSetRecords }
