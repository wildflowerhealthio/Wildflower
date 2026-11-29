/**
 * Group: an import's placed resources made into its incoming records, and
 * the references between those records found.
 *
 * @packageDocumentation
 */
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'

import type * as PlacedResource from '../3-place/placed-resource.ts'
import * as IncomingRecord from './incoming-record.ts'
import { type GroupedRecord, locateReferences } from './locate-references.ts'
import type * as RecordReferences from './record-references.ts'

/** An import's records, in plan order, beside the references between them. */
interface Grouped {
  readonly records: readonly IncomingRecord.Type[]
  readonly recordReferences: RecordReferences.Type
}

/**
 * The records `placedResources` are, and what those records say of each
 * other by their logical references ({@link locateReferences}).
 *
 * @param placedResources - Every placed resource of the import, in plan order
 * @returns Each record where its first placed resource is
 *
 * @remarks
 * Placed resources under one record key are one record
 * (`IncomingRecord.recordKeyOf`). This is the only place a record is made,
 * and the only one that sees which placed resources a record was made of.
 */
const groupPlacedResources = (placedResources: readonly PlacedResource.Type[]): Grouped => {
  const groupedRecords = groupInOrder(placedResources, IncomingRecord.recordKeyOf).map(
    ({ key, items }): GroupedRecord => ({
      record: IncomingRecord.fromPlacedResources(key, items),
      placedResources: items,
    })
  )
  return {
    records: groupedRecords.map(({ record }) => record),
    recordReferences: locateReferences(groupedRecords),
  }
}

export { groupPlacedResources }
