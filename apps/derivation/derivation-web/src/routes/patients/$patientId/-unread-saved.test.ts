import { describe, expect, it } from 'vite-plus/test'

import {
  nothingOnAnyDaySentenceOf,
  nothingOnDaySentenceOf,
  notSavedCellWordsOf,
  notSavedSentenceOf,
} from './-unread-saved.ts'

describe('what a page says of a value it reads as not saved', () => {
  it('should say it is not saved only while every entry on the server was read', () => {
    expect(
      [0, 1, 3].map((count) => [
        notSavedSentenceOf(count),
        notSavedCellWordsOf(count),
        nothingOnDaySentenceOf(count),
        nothingOnAnyDaySentenceOf(count),
      ])
    ).toEqual([
      [
        'Not saved.',
        'not saved',
        'Nothing is worked out for this day, and nothing this rule saved is on it.',
        'Nothing is worked out for any day, and nothing this rule saved is on any day.',
      ],
      [
        'Not found on the server; 1 entry there could not be read and may be this value.',
        'may be saved',
        'Nothing is worked out for this day, and nothing this rule saved was found on the server for it; 1 entry there could not be read and may be of this day.',
        'Nothing is worked out for any day, and nothing this rule saved was found on the server; 1 entry there could not be read.',
      ],
      [
        'Not found on the server; 3 entries there could not be read, and one may be this value.',
        'may be saved',
        'Nothing is worked out for this day, and nothing this rule saved was found on the server for it; 3 entries there could not be read, and one may be of this day.',
        'Nothing is worked out for any day, and nothing this rule saved was found on the server; 3 entries there could not be read.',
      ],
    ])
  })
})
