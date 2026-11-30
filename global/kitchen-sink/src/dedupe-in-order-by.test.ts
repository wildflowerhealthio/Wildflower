import { Data } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { dedupeInOrderBy } from './dedupe-in-order-by.ts'

describe('dedupeInOrderBy', () => {
  it('should keep the first item of each key, in the order the keys first come', () => {
    // Arrange
    const words = ['pear', 'apple', 'plum', 'avocado', 'cherry', 'peach']

    // Act
    const kept = dedupeInOrderBy(words, (word) => word.charAt(0))

    // Assert
    expect(kept).toEqual(['pear', 'apple', 'cherry'])
  })

  it('should compare keys by Equal, so two equal structs are one key', () => {
    // Arrange
    const entries = [
      { key: Data.struct({ system: 'a', value: '1' }), name: 'first' },
      { key: Data.struct({ system: 'b', value: '1' }), name: 'second' },
      { key: Data.struct({ system: 'a', value: '1' }), name: 'third' },
    ]

    // Act
    const kept = dedupeInOrderBy(entries, ({ key }) => key)

    // Assert
    expect(kept.map(({ name }) => name)).toEqual(['first', 'second'])
  })

  it('should keep nothing of no item', () => {
    // Arrange / Act
    const kept = dedupeInOrderBy([], (item: string) => item)

    // Assert
    expect(kept).toEqual([])
  })
})
