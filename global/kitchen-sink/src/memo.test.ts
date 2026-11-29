import { describe, expect, it } from 'vite-plus/test'

import * as Memo from './memo.ts'

/** A memo of word lists, beside how many times one was worked out. */
const countedMemo = (): {
  readonly memo: Memo.Type<{ readonly words: readonly string[] }>
  readonly workOut: (words: readonly string[]) => () => { readonly words: readonly string[] }
  readonly workedOut: () => number
} => {
  let count = 0
  return {
    memo: Memo.make(),
    workOut: (words) => () => {
      count += 1
      return { words }
    },
    workedOut: () => count,
  }
}

describe('Memo', () => {
  it('should give back the same result, worked out once, for the same objects and strings', () => {
    // Arrange
    const { memo, workOut, workedOut } = countedMemo()
    const first = {}
    const second = {}

    // Act
    const results = [
      Memo.getOrWorkOut(memo, [first, second, 'a'], workOut(['one'])),
      Memo.getOrWorkOut(memo, [first, second, 'a'], workOut(['two'])),
    ]

    // Assert
    expect({
      isSame: results[0] === results[1],
      words: results[1]?.words,
      workedOut: workedOut(),
    }).toEqual({
      isSame: true,
      words: ['one'],
      workedOut: 1,
    })
  })

  it('should compare objects by identity and strings by value', () => {
    // Arrange
    const { memo, workOut } = countedMemo()
    const first = { name: 'x' }
    const lookalike = { name: 'x' }

    // Act
    const words = [
      Memo.getOrWorkOut(memo, [first, 'a'], workOut(['first'])),
      Memo.getOrWorkOut(memo, [lookalike, 'a'], workOut(['lookalike'])),
      Memo.getOrWorkOut(memo, [first, 'a'], workOut(['same string'])),
      Memo.getOrWorkOut(memo, [first, 'b'], workOut(['other string'])),
    ].map((result) => result.words)

    // Assert
    expect(words).toEqual([['first'], ['lookalike'], ['first'], ['other string']])
  })

  it('should keep a key apart from a longer key it starts, and an object apart from a string', () => {
    // Arrange
    const { memo, workOut } = countedMemo()
    const first = {}
    const second = {}

    // Act
    const words = [
      Memo.getOrWorkOut(memo, [first], workOut(['short'])),
      Memo.getOrWorkOut(memo, [first, second], workOut(['long'])),
      Memo.getOrWorkOut(memo, [first, 'second'], workOut(['string'])),
      Memo.getOrWorkOut(memo, [first], workOut(['short again'])),
    ].map((result) => result.words)

    // Assert
    expect(words).toEqual([['short'], ['long'], ['string'], ['short']])
  })
})
