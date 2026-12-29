import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { DateSpelling, dateSpellingOf, decodesAsDateTime } from './dates.ts'

/** An instant as JSON writes one, in UTC: `2026-10-02T09:15:00.000Z`. */
const utcInstantArbitrary = fc
  .date({
    min: new Date('1900-01-01T00:00:00Z'),
    max: new Date('2100-01-01T00:00:00Z'),
    noInvalidDate: true,
  })
  .map((date) => date.toISOString())

/** A zone offset: `+05:30`, `-0400`. */
const offsetArbitrary = fc
  .tuple(
    fc.constantFrom('+', '-'),
    fc.integer({ min: 0, max: 14 }),
    fc.constantFrom('00', '30', '45'),
    fc.constantFrom(':', '')
  )
  .map(
    ([sign, hours, minutes, separator]) =>
      `${sign}${String(hours).padStart(2, '0')}${separator}${minutes}`
  )

describe('dateSpellingOf', () => {
  it('names each spelling the code knows, whatever the date', () => {
    fc.assert(
      fc.property(utcInstantArbitrary, offsetArbitrary, (instant, offset) => {
        const dateAndTime = instant.slice(0, 19)
        expect([
          dateSpellingOf(instant.slice(0, 10)),
          dateSpellingOf(instant),
          dateSpellingOf(`${dateAndTime}Z`),
          dateSpellingOf(`${dateAndTime}${offset}`),
          dateSpellingOf(dateAndTime),
          dateSpellingOf(instant.slice(0, 16)),
        ]).toEqual([
          DateSpelling.DateAlone,
          DateSpelling.InstantInUtc,
          DateSpelling.InstantInUtc,
          DateSpelling.InstantWithAnOffset,
          DateSpelling.DateAndTimeWithNoZone,
          DateSpelling.DateAndTimeWithNoZone,
        ])
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('counts anything else as other, never itself, a shape that does not decode too', () => {
    const values = [
      '10/02/2026',
      '2026-10',
      'Tuesday',
      '',
      '1759363200000',
      '2026-10-02 09:15',
      '2026-10-02T09:15:00 EST',
      '2026-10-02T00:00:00z',
      '2026-13-45',
      '2026-02-30',
    ]
    expect(values.map(dateSpellingOf)).toEqual(values.map(() => 'other'))
  })

  it('counts a value under an expected spelling only if it decodes', () => {
    const digits = (length: number): fc.Arbitrary<string> =>
      fc
        .integer({ min: 0, max: 10 ** length - 1 })
        .map((value) => String(value).padStart(length, '0'))
    const dateShaped = fc
      .tuple(digits(4), digits(2), digits(2), digits(2), digits(2), fc.constantFrom('', 'Z', 'z'))
      .chain(([year, month, day, hours, minutes, zone]) =>
        fc.constantFrom(
          `${year}-${month}-${day}`,
          `${year}-${month}-${day}T${hours}:${minutes}${zone}`
        )
      )
    fc.assert(
      fc.property(fc.oneof(dateShaped, utcInstantArbitrary, fc.string()), (value) => {
        const spelling = dateSpellingOf(value)
        const isExpected =
          spelling === DateSpelling.DateAlone || spelling === DateSpelling.InstantInUtc
        expect(!isExpected || decodesAsDateTime(value)).toBe(true)
      }),
      { numRuns: numRunsFor({ base: 500 }) }
    )
  })
})
