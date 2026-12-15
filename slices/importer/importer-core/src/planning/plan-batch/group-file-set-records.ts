/**
 * Group: an import's file-set records made into its incoming records, and
 * the references between those records found.
 *
 * @packageDocumentation
 */
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'

import {
  IncomingRecord,
  type FileSetRecord,
  RecordKeyed,
  type RecordReferences,
} from '../../domain/index.ts'
import { type GroupedRecord, locateReferences } from './locate-references.ts'

/** An import's records, in plan order, beside the references between them. */
interface Grouped {
  readonly records: readonly IncomingRecord.Type[]
  readonly recordReferences: RecordReferences.Type
}

/**
 * The records `fileSetRecords` are, and what those records say of each
 * other by their logical references ({@link locateReferences}).
 *
 * @param fileSetRecords - Every file-set record of the import, in plan order
 * @returns Each record where its first file-set record is
 *
 * @remarks
 * File-set records with equal keys become one incoming record
 * (`RecordKey.Type` says why). This is the only place a record is made,
 * and the only one that sees which file-set records a record was made of.
 */
const groupFileSetRecords = (fileSetRecords: readonly FileSetRecord.Type[]): Grouped => {
  const groupedRecords = groupInOrder(fileSetRecords, RecordKeyed.keyOf).map(
    ({ key, items }): GroupedRecord => ({
      record: IncomingRecord.fromFileSetRecords(key, items),
      fileSetRecords: items,
    })
  )
  return {
    records: groupedRecords.map(({ record }) => record),
    recordReferences: locateReferences(groupedRecords),
  }
}

export { groupFileSetRecords }
