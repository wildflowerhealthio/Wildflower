import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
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

  it('should hold a key and a longer key that starts with it apart', () => {
    // Arrange
    const map = WeakTupleMap.make<readonly [Named, ...Numbered[]], Words>()
    const named = { name: 'x' }
    const one = { number: 1 }
    const two = { number: 2 }

    // Act
    const words = [
      WeakTupleMap.getOrInsertComputed(map, [named, one, two], () => ({ words: ['longer'] })),
      WeakTupleMap.getOrInsertComputed(map, [named, one], () => ({ words: ['shorter'] })),
      WeakTupleMap.getOrInsertComputed(map, [named], () => ({ words: ['shortest'] })),
      WeakTupleMap.getOrInsertComputed(map, [named, one, two], () => ({ words: ['again'] })),
      WeakTupleMap.getOrInsertComputed(map, [named, one], () => ({ words: ['again'] })),
      WeakTupleMap.getOrInsertComputed(map, [named], () => ({ words: ['again'] })),
    ].map((value) => value.words)

    // Assert
    expect(words).toEqual([
      ['longer'],
      ['shorter'],
      ['shortest'],
      ['longer'],
      ['shorter'],
      ['shortest'],
    ])
  })

  it('should hold a key whose rest has no parts', () => {
    // Arrange
    const map = WeakTupleMap.make<readonly [Named, ...Numbered[]], Words>()
    const named = { name: 'x' }

    // Act
    const first = WeakTupleMap.getOrInsertComputed(map, [named], () => ({ words: ['first'] }))
    const second = WeakTupleMap.getOrInsertComputed(map, [named], () => ({ words: ['second'] }))

    // Assert
    expect({ isSame: first === second, words: second.words }).toEqual({
      isSame: true,
      words: ['first'],
    })
  })

  it('should hold apart two keys that differ only in a part of their rest', () => {
    // Arrange
    const map = WeakTupleMap.make<readonly [Named, ...Numbered[]], Words>()
    const named = { name: 'x' }
    const one = { number: 1 }
    const two = { number: 2 }
    const lookalike = { number: 2 }

    // Act
    const words = [
      WeakTupleMap.getOrInsertComputed(map, [named, one, two], () => ({ words: ['two'] })),
      WeakTupleMap.getOrInsertComputed(map, [named, one, lookalike], () => ({
        words: ['lookalike'],
      })),
      WeakTupleMap.getOrInsertComputed(map, [named, two, one], () => ({ words: ['reversed'] })),
    ].map((value) => value.words)

    // Assert
    expect(words).toEqual([['two'], ['lookalike'], ['reversed']])
  })
})

/** The engine's collector, made callable for the test that a map holds its keys weakly. */
const collectGarbage = (): (() => void) => {
  setFlagsFromString('--expose-gc')
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `gc` is a function once `--expose-gc` is set
  return runInNewContext('gc') as () => void
}

/** Whether `registry` has reported its object collected, after the collector has run and the event loop has turned. */
const isCollected = async (collected: () => boolean, gc: () => void): Promise<boolean> => {
  for (let attempt = 0; attempt < 20 && !collected(); attempt += 1) {
    gc()
    // oxlint-disable-next-line no-await-in-loop -- each turn lets the registry report
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return collected()
}

describe('WeakTupleMap holding', () => {
  it('should let a value go once any part of its key goes, and keep it while every part stays', async () => {
    // Arrange
    const gc = collectGarbage()
    const map = WeakTupleMap.make<readonly [Named, ...Numbered[]], Words>()
    const named = { name: 'x' }
    const kept = { number: 1 }
    const collectedWords = new Set<string>()
    const registry = new FinalizationRegistry<string>((words) => collectedWords.add(words))
    /** Holds a value under `named`, `kept` and a part dropped at once, and one under `named` and `kept` alone. */
    const holdValues = (): void => {
      registry.register(
        WeakTupleMap.getOrInsertComputed(map, [named, kept, { number: 2 }], () => ({
          words: ['dropped part'],
        })),
        'dropped part'
      )
      registry.register(
        WeakTupleMap.getOrInsertComputed(map, [named, kept], () => ({ words: ['kept'] })),
        'kept'
      )
    }

    // Act
    holdValues()
    const isDroppedCollected = await isCollected(() => collectedWords.has('dropped part'), gc)
    const keptWords = WeakTupleMap.getOrInsertComputed(map, [named, kept], () => ({
      words: ['computed again'],
    })).words

    // Assert
    expect({ isDroppedCollected, isKeptCollected: collectedWords.has('kept'), keptWords }).toEqual({
      isDroppedCollected: true,
      isKeptCollected: false,
      keptWords: ['kept'],
    })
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

  it('should not be a map of keys with a rest when its keys have none, nor the other way', () => {
    expectTypeOf<WeakTupleMap.Type<readonly [Named, ...Numbered[]], Words>>().not.toExtend<
      WeakTupleMap.Type<readonly [Named], Words>
    >()
    expectTypeOf<WeakTupleMap.Type<readonly [Named], Words>>().not.toExtend<
      WeakTupleMap.Type<readonly [Named, ...Numbered[]], Words>
    >()
  })

  it('should take keys of any length its rest allows, and no other', () => {
    expectTypeOf(WeakTupleMap.getOrInsertComputed<readonly [Named, ...Numbered[]], Words>)
      .parameter(1)
      .toEqualTypeOf<readonly [Named, ...Numbered[]]>()
  })
})
