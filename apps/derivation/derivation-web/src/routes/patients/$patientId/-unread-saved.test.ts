import { StoredResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import type { LeftOutOfRecord } from './-left-out.ts'
import { notSavedCellWordsOf, notSavedSentenceOf, unreadSavedCountOf } from './-unread-saved.ts'

/** A left-out saved value whose days are `days`, standing in for the resource. */
const leftOutOn = (...days: ReadonlyArray<string>): LeftOutOfRecord['ownStored'][number] => ({
  resource: Schema.decodeUnknownSync(StoredResourceSchema)({
    resourceType: 'Observation',
    id: days.join('.') || 'no-day',
    status: 'final',
    code: { text: 'A value' },
  }),
  summary: 'could not be read',
  reason: 'could not be read',
})

const daysOf = (resource: { readonly id: string }): ReadonlyArray<string> =>
  resource.id === 'no-day' ? [] : resource.id.split('.')

describe('unreadSavedCountOf', () => {
  it('should count every undecoded entry, and the left-out saved values on the days asked or on no day', () => {
    const leftOut = {
      undecodedStoredCount: 2,
      ownStored: [leftOutOn('2026-12-02'), leftOutOn('2026-12-03'), leftOutOn()],
    }

    expect({
      day2: unreadSavedCountOf(leftOut, daysOf, Option.some(['2026-12-02'])),
      day4: unreadSavedCountOf(leftOut, daysOf, Option.some(['2026-12-04'])),
      record: unreadSavedCountOf(leftOut, daysOf, Option.none()),
      whole: unreadSavedCountOf({ undecodedStoredCount: 0, ownStored: [] }, daysOf, Option.none()),
    }).toEqual({ day2: 4, day4: 3, record: 5, whole: 0 })
  })
})

describe('notSavedSentenceOf and notSavedCellWordsOf', () => {
  it('should say a value is not saved only while the saved values were read whole', () => {
    expect(
      [0, 1, 3].map((count) => [notSavedSentenceOf(count), notSavedCellWordsOf(count)])
    ).toEqual([
      ['Not saved.', 'not saved'],
      [
        'Not found on the server; 1 entry on the server could not be read and may be this value.',
        'may be saved',
      ],
      [
        'Not found on the server; 3 entries on the server could not be read, and one may be this value.',
        'may be saved',
      ],
    ])
  })
})
