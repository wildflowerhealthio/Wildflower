import { describe, expect, it } from 'vite-plus/test'

import { WeakTupleMap } from './index.ts'

/** A compute function giving `{ words }`, beside how many times it was called. */
const countedCompute = (): {
  readonly compute: (words: readonly string[]) => () => { readonly words: readonly string[] }
  readonly computed: () => number
} => {
  let count = 0
  return {
    compute: (words) => () => {
      count += 1
      return { words }
    },
    computed: () => count,
  }
}

describe('WeakTupleMap.getOrInsertComputed', () => {
  it('should give back the same value, computed once, for the same objects', () => {
    // Arrange
    const map = WeakTupleMap.make<
      readonly [object, object],
      { readonly words: readonly string[] }
    >()
    const { compute, computed } = countedCompute()
    const first = {}
    const second = {}

    // Act
    const values = [
      WeakTupleMap.getOrInsertComputed(map, [first, second], compute(['one'])),
      WeakTupleMap.getOrInsertComputed(map, [first, second], compute(['two'])),
    ]

    // Assert
    expect({
      isSame: values[0] === values[1],
      words: values[1]?.words,
      computed: computed(),
    }).toEqual({ isSame: true, words: ['one'], computed: 1 })
  })

  it('should compare each part by identity, not by its contents', () => {
    // Arrange
    const map = WeakTupleMap.make<
      readonly [object, object],
      { readonly words: readonly string[] }
    >()
    const { compute } = countedCompute()
    const first = { name: 'x' }
    const lookalike = { name: 'x' }
    const second = {}

    // Act
    const words = [
      WeakTupleMap.getOrInsertComputed(map, [first, second], compute(['first'])),
      WeakTupleMap.getOrInsertComputed(map, [lookalike, second], compute(['lookalike'])),
      WeakTupleMap.getOrInsertComputed(map, [second, first], compute(['swapped'])),
      WeakTupleMap.getOrInsertComputed(map, [first, second], compute(['first again'])),
    ].map((value) => value.words)

    // Assert
    expect(words).toEqual([['first'], ['lookalike'], ['swapped'], ['first']])
  })

  it('should keep a key apart from a longer key it starts', () => {
    // Arrange
    const map = WeakTupleMap.make<
      readonly [object, ...object[]],
      { readonly words: readonly string[] }
    >()
    const { compute } = countedCompute()
    const first = {}
    const second = {}

    // Act
    const words = [
      WeakTupleMap.getOrInsertComputed(map, [first], compute(['short'])),
      WeakTupleMap.getOrInsertComputed(map, [first, second], compute(['long'])),
      WeakTupleMap.getOrInsertComputed(map, [first], compute(['short again'])),
    ].map((value) => value.words)

    // Assert
    expect(words).toEqual([['short'], ['long'], ['short']])
  })

  it('should hold a computed undefined, computing it once', () => {
    // Arrange
    const map = WeakTupleMap.make<readonly [object], undefined>()
    const key = {}
    let computed = 0
    const compute = (): undefined => {
      computed += 1
      return undefined
    }

    // Act
    WeakTupleMap.getOrInsertComputed(map, [key], compute)
    WeakTupleMap.getOrInsertComputed(map, [key], compute)

    // Assert
    expect(computed).toBe(1)
  })

  it('should hand compute the key it is called with', () => {
    // Arrange
    const map = WeakTupleMap.make<readonly [object, object], readonly object[]>()
    const first = {}
    const second = {}

    // Act
    const value = WeakTupleMap.getOrInsertComputed(map, [first, second], (key) => [...key])

    // Assert
    expect(value[0] === first && value[1] === second).toBe(true)
  })
})
