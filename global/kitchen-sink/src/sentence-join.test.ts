import { describe, expect, test } from 'vite-plus/test'

import { sentenceJoin, sentencePiecesOf } from './sentence-join.ts'

describe('sentenceJoin', () => {
  test('empty list renders empty', () => {
    expect(sentenceJoin([])).toBe('')
  })

  test('a single part renders verbatim', () => {
    expect(sentenceJoin(['create'])).toBe('create')
  })

  test('two parts join with "and", no comma', () => {
    expect(sentenceJoin(['create', 'read'])).toBe('create and read')
  })

  test('three or more parts use the Oxford comma', () => {
    expect(sentenceJoin(['create', 'read', 'update'])).toBe('create, read, and update')
  })
})

describe('sentencePiecesOf', () => {
  test('sets each part apart from the text between two', () => {
    expect(sentencePiecesOf(['a', 'b', 'c'])).toEqual([
      { type: 'element', value: 'a' },
      { type: 'literal', value: ', ' },
      { type: 'element', value: 'b' },
      { type: 'literal', value: ', and ' },
      { type: 'element', value: 'c' },
    ])
  })
})
