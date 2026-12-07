import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { TextKeyedMap } from './index.ts'

/**
 * Covers a text-keyed map: two keys of one text are one key, whatever
 * objects they are; the functions named for `HashMap`'s do as those do; and
 * the three for maps of lists group, append and read a list.
 */

/** A URL's text: its `href`. */
const hrefOf = ({ href }: URL): string => href

describe('TextKeyedMap', () => {
  it('should hold a value under every key of the same text', () => {
    // Arrange
    const map = TextKeyedMap.fromIterable({
      textOf: hrefOf,
      entries: [
        [new URL('https://a.example/x'), 'x'],
        [new URL('https://a.example/y'), 'y'],
      ],
    })

    // Act
    const read = [
      TextKeyedMap.get(map, new URL('https://a.example/x')),
      TextKeyedMap.get(map, new URL('https://A.example/y')),
      TextKeyedMap.get(map, new URL('https://a.example/z')),
    ]

    // Assert
    expect(read).toEqual([Option.some('x'), Option.some('y'), Option.none()])
  })

  it('should hold the later value of two entries under one key', () => {
    // Arrange / Act
    const map = TextKeyedMap.fromIterable({
      textOf: hrefOf,
      entries: [
        [new URL('https://a.example/x'), 'first'],
        [new URL('https://a.example/x'), 'second'],
      ],
    })

    // Assert
    expect(TextKeyedMap.toValues(map)).toEqual(['second'])
  })

  it('should hold nothing when empty', () => {
    // Arrange / Act
    const map = TextKeyedMap.empty<URL, string>(hrefOf)

    // Assert
    expect({
      values: TextKeyedMap.toValues(map),
      read: TextKeyedMap.get(map, new URL('https://a.example/x')),
    }).toEqual({ values: [], read: Option.none() })
  })

  it('should set, change and remove the value under a key by what modify gives', () => {
    // Arrange
    const x = new URL('https://a.example/x')
    const empty = TextKeyedMap.empty<URL, number>(hrefOf)

    // Act
    const set = TextKeyedMap.modifyAt(empty, x, () => Option.some(1))
    const changed = TextKeyedMap.modifyAt(
      set,
      x,
      Option.map((held) => held + 1)
    )
    const removed = TextKeyedMap.modifyAt(changed, x, () => Option.none())

    // Assert
    expect([set, changed, removed].map(TextKeyedMap.toValues)).toEqual([[1], [2], []])
  })

  it('should leave the map it was given unchanged', () => {
    // Arrange
    const x = new URL('https://a.example/x')
    const map = TextKeyedMap.fromIterable({ textOf: hrefOf, entries: [[x, 1]] })

    // Act
    TextKeyedMap.modifyAt(map, x, () => Option.some(2))

    // Assert
    expect(TextKeyedMap.get(map, x)).toEqual(Option.some(1))
  })
})

describe('TextKeyedMap.filterMap', () => {
  it('should hold what the function gives of each value under the same key, and drop a key it gives None for', () => {
    // Arrange
    const x = new URL('https://a.example/x')
    const y = new URL('https://a.example/y')
    const map = TextKeyedMap.fromIterable({
      textOf: hrefOf,
      entries: [
        [x, 1],
        [y, 2],
      ],
    })

    // Act
    const evensDoubled = TextKeyedMap.filterMap(map, (value) =>
      value % 2 === 0 ? Option.some(`${value * 2}`) : Option.none()
    )

    // Assert
    expect({
      underX: TextKeyedMap.get(evensDoubled, new URL('https://a.example/x')),
      underY: TextKeyedMap.get(evensDoubled, new URL('https://a.example/y')),
      values: TextKeyedMap.toValues(evensDoubled),
    }).toEqual({ underX: Option.none(), underY: Option.some('4'), values: ['4'] })
  })
})

describe('TextKeyedMap, a map of lists', () => {
  it('should group every value under its key, in the order given', () => {
    // Arrange / Act
    const map = TextKeyedMap.fromGroupedEntries({
      textOf: hrefOf,
      entries: [
        [new URL('https://a.example/x'), 1],
        [new URL('https://a.example/y'), 2],
        [new URL('https://a.example/x'), 3],
      ],
    })

    // Assert
    expect([
      TextKeyedMap.listAt(map, new URL('https://a.example/x')),
      TextKeyedMap.listAt(map, new URL('https://a.example/y')),
    ]).toEqual([[1, 3], [2]])
  })

  it('should read an empty list under a key that holds none', () => {
    // Arrange
    const map = TextKeyedMap.fromGroupedEntries({
      textOf: hrefOf,
      entries: [[new URL('https://a.example/x'), 1]],
    })

    // Act
    const list = TextKeyedMap.listAt(map, new URL('https://a.example/z'))

    // Assert
    expect(list).toEqual([])
  })

  it('should append to the list under a key, and start one where there is none', () => {
    // Arrange
    const x = new URL('https://a.example/x')
    const y = new URL('https://a.example/y')
    const map = TextKeyedMap.fromGroupedEntries({ textOf: hrefOf, entries: [[x, 1]] })

    // Act
    const appended = TextKeyedMap.appendAt(TextKeyedMap.appendAt(map, x, 2), y, 3)

    // Assert
    expect([TextKeyedMap.listAt(appended, x), TextKeyedMap.listAt(appended, y)]).toEqual([
      [1, 2],
      [3],
    ])
  })
})
