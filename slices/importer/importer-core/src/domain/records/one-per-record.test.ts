import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { detached } from '../../testing/import-plan.test-helpers.ts'
import * as OnePerRecord from './one-per-record.ts'
import * as RecordKey from './record-key.ts'

/**
 * Covers one value per record: the values come back in the order given,
 * each is found by a key equal to its record's, and two values of one
 * record are refused; and that a map of one holds what is made of each
 * value, in the same order, under the same record's key. The values are
 * record keys, each record keyed and answering with itself.
 */

/** The key of a record with no key identifier and no source URL, keyed by `batchScopedKey`. */
const keyedBy = (batchScopedKey: string): RecordKey.Type =>
  RecordKey.make({
    resource: detached({ resourceType: 'Binary', contentType: 'text/plain' }),
    sourceUrl: Option.none(),
    batchScopedKey,
  })

describe('OnePerRecord.fromValues', () => {
  it('should hold its values in the order given, find each by a key equal to its record’s, and find none for another record', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string(), { minLength: 1, maxLength: 12 }),
        ([absent, ...batchScopedKeys]) => {
          // Arrange
          const values = batchScopedKeys.map(keyedBy)

          // Act
          const onePerRecord = OnePerRecord.fromValues(values)

          // Assert
          expect({
            inOrder: OnePerRecord.inOrder(onePerRecord),
            found: batchScopedKeys.map((batchScopedKey) =>
              OnePerRecord.get(onePerRecord, keyedBy(batchScopedKey))
            ),
            foundForAnotherRecord: OnePerRecord.get(onePerRecord, keyedBy(absent ?? '')),
          }).toEqual({
            inOrder: values,
            found: values.map(Option.some),
            foundForAnotherRecord: Option.none(),
          })
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should refuse two values of one record, naming the record', () => {
    // Arrange
    const values = [keyedBy('a.har/tyra'), keyedBy('a.har/brown'), keyedBy('a.har/tyra')]

    // Act / Assert
    expect(() => OnePerRecord.fromValues(values)).toThrow(
      'Two values are of the one record under {"batchScopedKey":"a.har/tyra","_tag":"ByBatchScopedKey"}'
    )
  })
})

describe('OnePerRecord.map', () => {
  it('should hold what is made of each value, in the same order, each found by the key of the record it was made for', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string(), { minLength: 1, maxLength: 12 }),
        ([absent, ...batchScopedKeys]) => {
          // Arrange
          const keys = batchScopedKeys.map(keyedBy)
          const onePerRecord = OnePerRecord.fromValues(keys)

          // Act
          const mapped = OnePerRecord.map(onePerRecord, (key) => ({ madeFor: key }))

          // Assert
          expect({
            inOrder: OnePerRecord.inOrder(mapped),
            found: batchScopedKeys.map((batchScopedKey) =>
              OnePerRecord.get(mapped, keyedBy(batchScopedKey))
            ),
            foundForAnotherRecord: OnePerRecord.get(mapped, keyedBy(absent ?? '')),
          }).toEqual({
            inOrder: keys.map((key) => ({ madeFor: key })),
            found: keys.map((key) => Option.some({ madeFor: key })),
            foundForAnotherRecord: Option.none(),
          })
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
