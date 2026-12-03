/**
 * Group: an import's placed resources made into its incoming records, and
 * the references between those records found.
 *
 * @packageDocumentation
 */
import { groupInOrder } from '@wildflowerhealthio/kitchen-sink'

import * as IncomingRecord from '../../domain/records/incoming-record.ts'
import * as PlacedResource from '../../domain/records/placed-resource.ts'
import type * as RecordReferences from '../../domain/records/record-references.ts'
import { type GroupedRecord, locateReferences } from './locate-references.ts'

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
 * (`PlacedResource.recordKeyOf`). This is the only place a record is made,
 * and the only one that sees which placed resources a record was made of.
 */
const groupPlacedResources = (placedResources: readonly PlacedResource.Type[]): Grouped => {
  const groupedRecords = groupInOrder(placedResources, PlacedResource.recordKeyOf).map(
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
