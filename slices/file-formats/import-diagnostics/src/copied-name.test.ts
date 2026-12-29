import { describe, expect, it } from 'vite-plus/test'

import { CopiedName } from './index.ts'

describe('CopiedName.statusWordOf', () => {
  it('shows a status or flag word of one token of ASCII letters', () => {
    expect(['Filled', 'H', 'on-hold', 'NOT_DISPENSED'].map(CopiedName.statusWordOf)).toEqual([
      'Filled',
      'H',
      'on-hold',
      'NOT_DISPENSED',
    ])
  })

  it('counts under other a full name, a name in another script or with an apostrophe, an email, a hostname, a date, an id and anything over 24 characters', () => {
    expect(
      [
        'Ruth Marks',
        '山田太郎',
        "Mary-Jane O'Brien",
        'Zoë',
        'jane@example.com',
        'pharmacy.example.com',
        '2026-03-01',
        'RX12345',
        'a'.repeat(25),
        '',
      ].map(CopiedName.statusWordOf)
    ).toEqual(Array.from({ length: 10 }, () => 'other'))
  })

  it('shows a one-word name, which it cannot tell from a status word: a question copies only from a field of the portal’s own words', () => {
    expect(CopiedName.statusWordOf('Smith')).toBe('Smith')
  })
})

describe('CopiedName.fieldPathWordOf', () => {
  it('joins identifier-shaped keys with a dot and marks arrays and maps, up to 80 characters', () => {
    expect([
      CopiedName.fieldPathWordOf(['dispenses', '[]', 'din']),
      CopiedName.fieldPathWordOf(['[]', 'extra']),
      CopiedName.fieldPathWordOf(['byStore', '{}', 'hours']),
      CopiedName.fieldPathWordOf(['prescriptionHistoryResponse', '[]', 'dispensedQuantity']),
    ]).toEqual([
      'dispenses[].din',
      '[].extra',
      'byStore{}.hours',
      'prescriptionHistoryResponse[].dispensedQuantity',
    ])
  })

  it('counts under other a path with a key that is no identifier or over 40 characters, or a path over 80', () => {
    expect([
      CopiedName.fieldPathWordOf(['dispenses', '[]', 'rx12345']),
      CopiedName.fieldPathWordOf(['Ruth Marks']),
      CopiedName.fieldPathWordOf(['https://example.com']),
      CopiedName.fieldPathWordOf(['a'.repeat(41)]),
      CopiedName.fieldPathWordOf(['a'.repeat(30), 'b'.repeat(30), 'c'.repeat(30)]),
    ]).toEqual(Array.from({ length: 5 }, () => 'other'))
  })
})
