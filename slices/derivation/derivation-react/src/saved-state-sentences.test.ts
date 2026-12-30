import { Option } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { savedStateLineOf } from './saved-state-sentences.ts'

/**
 * The line for `newCount` new, `updated` updated and `unread` unread entries,
 * each of which names no id, so may be any new value; null for none.
 */
const lineFor = (newCount: number, updated: number, unread: number): string | null =>
  Option.getOrNull(
    savedStateLineOf(
      { new: newCount, updated, orphaned: 0 },
      {
        inRecordCount: unread,
        atNewValuesCount: newCount === 0 ? 0 : unread,
        newMayBeSavedCount: newCount,
      }
    )
  )

describe('savedStateLineOf', () => {
  it.each([
    [0, 0, 0, null],
    [4, 0, 0, '4 new values are not yet saved to the server.'],
    [1, 1, 0, '1 new and 1 updated values are not yet saved to the server.'],
    [0, 1, 0, '1 updated value is not yet saved to the server.'],
    [0, 0, 1, '1 entry among the values on the server could not be read.'],
    [0, 0, 3, '3 entries among the values on the server could not be read.'],
    [
      0,
      1,
      1,
      '1 entry among the values on the server could not be read. 1 updated value is not yet saved to the server.',
    ],
    [
      0,
      3,
      3,
      '3 entries among the values on the server could not be read. 3 updated values are not yet saved to the server.',
    ],
    [
      1,
      0,
      1,
      '1 new value was not found on the server. 1 entry there could not be read; if it is that value, saving replaces it.',
    ],
    [
      1,
      0,
      3,
      '1 new value was not found on the server. 3 entries there could not be read; if any is that value, saving replaces it.',
    ],
    [
      4,
      0,
      1,
      '4 new values were not found on the server. 1 entry there could not be read; if it is one of them, saving replaces it.',
    ],
    [
      4,
      0,
      3,
      '4 new values were not found on the server. 3 entries there could not be read; if any is one of them, saving replaces it.',
    ],
    [
      1,
      1,
      1,
      '1 new value was not found on the server. 1 entry there could not be read; if it is that value, saving replaces it. 1 updated value is not yet saved to the server.',
    ],
    [
      1,
      3,
      3,
      '1 new value was not found on the server. 3 entries there could not be read; if any is that value, saving replaces it. 3 updated values are not yet saved to the server.',
    ],
    [
      4,
      1,
      1,
      '4 new values were not found on the server. 1 entry there could not be read; if it is one of them, saving replaces it. 1 updated value is not yet saved to the server.',
    ],
    [
      4,
      3,
      3,
      '4 new values were not found on the server. 3 entries there could not be read; if any is one of them, saving replaces it. 3 updated values are not yet saved to the server.',
    ],
  ] as const)(
    'should say %i new, %i updated and %i unread entries in whole sentences',
    (newCount, updated, unread, line) => {
      expect(lineFor(newCount, updated, unread)).toBe(line)
    }
  )

  it.each([
    [
      4,
      0,
      1,
      0,
      '1 entry among the values on the server could not be read. 4 new values are not yet saved to the server.',
    ],
    [
      4,
      1,
      2,
      1,
      '1 new value was not found on the server. 1 entry there could not be read; if it is that value, saving replaces it. 3 new and 1 updated values are not yet saved to the server.',
    ],
  ] as const)(
    'should say %i new, %i updated and %i unread entries, %i of them at a new value by id',
    (newCount, updated, unread, atNewValues, line) => {
      expect(
        Option.getOrNull(
          savedStateLineOf(
            { new: newCount, updated, orphaned: 0 },
            {
              inRecordCount: unread,
              atNewValuesCount: atNewValues,
              newMayBeSavedCount: atNewValues,
            }
          )
        )
      ).toBe(line)
    }
  )
})
