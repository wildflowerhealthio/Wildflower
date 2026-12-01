import { describe, expect, expectTypeOf, it } from 'vite-plus/test'

import { WeakTupleMap } from './index.ts'

/** A named thing, the first part of the tests' keys. */
interface Named {
  readonly name: string
}

/** A numbered thing, the second part of the tests' keys. */
interface Numbered {
  readonly number: number
}

/** The value the tests hold: the words it was computed from. */
interface Words {
  readonly words: readonly string[]
}

/** A map from a named thing and a numbered thing to words. */
const makeMap = (): WeakTupleMap.Type<readonly [Named, Numbered], Words> => WeakTupleMap.make()

describe('WeakTupleMap.getOrInsertComputed', () => {
  it('should give back the same value, computed once, for the same objects', () => {
    // Arrange
    const map = makeMap()
    const named = { name: 'x' }
    const numbered = { number: 1 }
    let computed = 0
    const compute =
      (words: readonly string[]): (() => Words) =>
      () => {
        computed += 1
        return { words }
      }

    // Act
    const first = WeakTupleMap.getOrInsertComputed(map, [named, numbered], compute(['one']))
    const second = WeakTupleMap.getOrInsertComputed(map, [named, numbered], compute(['two']))

    // Assert
    expect({ isSame: first === second, words: second.words, computed }).toEqual({
      isSame: true,
      words: ['one'],
      computed: 1,
    })
  })

  it('should compare each part by identity, not by its contents', () => {
    // Arrange
    const map = makeMap()
    const named = { name: 'x' }
    const lookalike = { name: 'x' }
    const numbered = { number: 1 }
    const numberedLookalike = { number: 1 }

    // Act
    const words = [
      WeakTupleMap.getOrInsertComputed(map, [named, numbered], () => ({ words: ['first'] })),
      WeakTupleMap.getOrInsertComputed(map, [lookalike, numbered], () => ({
        words: ['another first part'],
      })),
      WeakTupleMap.getOrInsertComputed(map, [named, numberedLookalike], () => ({
        words: ['another second part'],
      })),
      WeakTupleMap.getOrInsertComputed(map, [named, numbered], () => ({ words: ['first again'] })),
    ].map((value) => value.words)

    // Assert
    expect(words).toEqual([['first'], ['another first part'], ['another second part'], ['first']])
  })

  it('should hold a computed undefined, computing it once', () => {
    // Arrange
    const map = WeakTupleMap.make<readonly [Named], undefined>()
    const named = { name: 'x' }
    let computed = 0
    const compute = (): undefined => {
      computed += 1
      return undefined
    }

    // Act
    WeakTupleMap.getOrInsertComputed(map, [named], compute)
    WeakTupleMap.getOrInsertComputed(map, [named], compute)

    // Assert
    expect(computed).toBe(1)
  })

  it('should hand compute the key it is called with', () => {
    // Arrange
    const map = WeakTupleMap.make<readonly [Named, Numbered], readonly [Named, Numbered]>()
    const named = { name: 'x' }
    const numbered = { number: 1 }

    // Act
    const [namedHanded, numberedHanded] = WeakTupleMap.getOrInsertComputed(
      map,
      [named, numbered],
      (key) => key
    )

    // Assert
    expect(namedHanded === named && numberedHanded === numbered).toBe(true)
  })
})

describe('WeakTupleMap.Type', () => {
  it('should take only keys of its own shape', () => {
    expectTypeOf(WeakTupleMap.getOrInsertComputed<readonly [Named, Numbered], Words>)
      .parameter(1)
      .toEqualTypeOf<readonly [Named, Numbered]>()
  })

  it('should not be a map of another key shape or another value', () => {
    expectTypeOf<WeakTupleMap.Type<readonly [Named, Numbered], Words>>().not.toExtend<
      WeakTupleMap.Type<readonly [Numbered, Named], Words>
    >()
    expectTypeOf<WeakTupleMap.Type<readonly [Named, Numbered], Words>>().not.toExtend<
      WeakTupleMap.Type<readonly [Named], Words>
    >()
    expectTypeOf<WeakTupleMap.Type<readonly [Named, Numbered], Words>>().not.toExtend<
      WeakTupleMap.Type<readonly [Named, Numbered], Named>
    >()
  })
})
