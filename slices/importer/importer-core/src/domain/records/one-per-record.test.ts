import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, FastCheck as fc, Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { detached } from '../../testing/import-plan.test-helpers.ts'
import * as OnePerRecord from './one-per-record.ts'
import * as RecordKey from './record-key.ts'

/**
 * Covers one value per record: the values come back in the order given,
 * each is found by a key equal to its record's, and two values of one
 * record are refused; and that one made from a previous one is the one
 * made of the values alone. The values are record keys, each record keyed
 * and answering with itself.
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
      'Two values are of the one record under importer:a.har/tyra'
    )
  })
})

/**
 * What a value of a previous list becomes in the list made after it, by
 * how it is changed: kept as the object it was, replaced by another object
 * of the same record, replaced by a value of another record, or left out.
 */
const VALUES_AFTER = {
  kept: (previousValue: RecordKey.Type) => [previousValue],
  replaced: (_: RecordKey.Type, batchScopedKey: string) => [keyedBy(batchScopedKey)],
  ofAnotherRecord: (_: RecordKey.Type, batchScopedKey: string) => [
    keyedBy(`${batchScopedKey}/other`),
  ],
  leftOut: () => [],
} satisfies Record<
  string,
  (previousValue: RecordKey.Type, batchScopedKey: string) => readonly RecordKey.Type[]
>

/** How one value is changed, a kept value twice as likely as each other change. */
const changeArbitrary = fc.constantFrom<keyof typeof VALUES_AFTER>(
  'kept',
  'kept',
  'replaced',
  'ofAnotherRecord',
  'leftOut'
)

/** What `make` gives, as the place each value it holds has in `values`, in order; or what it throws. */
const outcomeOf = (
  values: readonly RecordKey.Type[],
  make: () => OnePerRecord.Type<RecordKey.Type>
): unknown => {
  try {
    return { placesInOrder: OnePerRecord.inOrder(make()).map((value) => values.indexOf(value)) }
  } catch (error) {
    return { thrown: String(error) }
  }
}

describe('OnePerRecord.fromValuesReusing', () => {
  it('should give what fromValues gives of the values, the same objects in the same order or the same refusal, whatever was made before', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f'), changeArbitrary), {
          maxLength: 6,
        }),
        fc.array(fc.constantFrom('a', 'b', 'g'), { maxLength: 2 }),
        fc.boolean(),
        (changes, added, isReversed) => {
          // Arrange
          const previousValues = Arr.dedupe(changes.map(([batchScopedKey]) => batchScopedKey)).map(
            keyedBy
          )
          const previous = OnePerRecord.fromValues(previousValues)
          const valuesAfter = [
            ...Arr.zip(previousValues, changes).flatMap(
              ([previousValue, [batchScopedKey, change]]) =>
                VALUES_AFTER[change](previousValue, batchScopedKey)
            ),
            ...added.map(keyedBy),
          ]
          const values = isReversed ? valuesAfter.toReversed() : valuesAfter

          // Act
          const reusing = outcomeOf(values, () => OnePerRecord.fromValuesReusing(previous, values))

          // Assert
          expect(reusing).toEqual(outcomeOf(values, () => OnePerRecord.fromValues(values)))
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should give what fromValues gives of the values when some of the previous ones are replaced, each by another object of the same record', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(fc.string(), fc.boolean()), {
          selector: ([batchScopedKey]) => batchScopedKey,
          minLength: 1,
          maxLength: 8,
        }),
        (keysAndIsReplaced) => {
          // Arrange
          const previousValues = keysAndIsReplaced.map(([batchScopedKey]) =>
            keyedBy(batchScopedKey)
          )
          const previous = OnePerRecord.fromValues(previousValues)
          const values = Arr.zip(previousValues, keysAndIsReplaced).map(
            ([previousValue, [batchScopedKey, isReplaced]]) =>
              isReplaced ? keyedBy(batchScopedKey) : previousValue
          )

          // Act
          const reusing = outcomeOf(values, () => OnePerRecord.fromValuesReusing(previous, values))

          // Assert
          expect(reusing).toEqual(outcomeOf(values, () => OnePerRecord.fromValues(values)))
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('should give back the previous one itself when every value is the object it holds', () => {
    // Arrange
    const values = [keyedBy('a.har/tyra'), keyedBy('a.har/brown')]
    const previous = OnePerRecord.fromValues(values)

    // Act
    const reusing = OnePerRecord.fromValuesReusing(previous, [...values])

    // Assert
    expect(reusing).toBe(previous)
  })
})
