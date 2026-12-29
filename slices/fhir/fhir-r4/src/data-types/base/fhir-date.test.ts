import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, DateTime, FastCheck as fc, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as FhirDate from './fhir-date.ts'
import { DateSchema } from './primitives.ts'

const fhirDate = Schema.decodeSync(DateSchema)
const UTC = DateTime.zoneMakeOffset(0)
const TORONTO = DateTime.zoneUnsafeMakeNamed('America/Toronto')

const twoDigits = (value: number): string => String(value).padStart(2, '0')

/**
 * A date at each precision, with the epoch-ms of its own start and of the
 * next day, month or year's start in UTC, computed by `Date.UTC` rather than
 * the subject's own rule.
 */
const dateWithUtcSpanArb = fc
  .record({
    year: fc.integer({ min: 1000, max: 9998 }),
    month: fc.integer({ min: 1, max: 12 }),
    dayFraction: fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
    precision: fc.constantFrom('year', 'month', 'day'),
  })
  .map(({ year, month, dayFraction, precision }) => {
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const day = 1 + Math.floor(dayFraction * daysInMonth)
    if (precision === 'year')
      return {
        date: fhirDate(String(year)),
        start: Date.UTC(year, 0, 1),
        nextStart: Date.UTC(year + 1, 0, 1),
      }
    if (precision === 'month')
      return {
        date: fhirDate(`${year}-${twoDigits(month)}`),
        start: Date.UTC(year, month - 1, 1),
        nextStart: Date.UTC(year, month, 1),
      }
    return {
      date: fhirDate(`${year}-${twoDigits(month)}-${twoDigits(day)}`),
      start: Date.UTC(year, month - 1, day),
      nextStart: Date.UTC(year, month - 1, day + 1),
    }
  })

describe('DateSchema', () => {
  test.each(['2026', '2026-03', '2026-03-31', '2024-02-29'])('keeps %j as written', (wire) => {
    expect(Schema.encodeSync(DateSchema)(fhirDate(wire))).toBe(wire)
  })

  test.each(['2026-02-30', '2025-02-29', '2026-13', '2026-3', '2026-03-31T09:00:00Z', ''])(
    'refuses %j',
    (wire) => {
      expect(Schema.decodeUnknownOption(DateSchema)(wire)._tag).toBe('None')
    }
  )

  test('property: every generated date decodes from its own text', () => {
    fc.assert(
      fc.property(Arbitrary.make(DateSchema), (date) => {
        expect(fhirDate(date)).toBe(date)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

describe('FhirDate.precisionOf', () => {
  test.each([
    ['2026', 'year'],
    ['2026-03', 'month'],
    ['2026-03-31', 'day'],
  ])('%j is written to the %s', (wire, precision) => {
    expect(FhirDate.precisionOf(fhirDate(wire))).toBe(precision)
  })
})

describe('FhirDate.startIn and endIn', () => {
  test('property: in UTC, run from the start of the day, month or year to 1 ms before the next', () => {
    fc.assert(
      fc.property(dateWithUtcSpanArb, ({ date, start, nextStart }) => {
        expect({
          start: DateTime.toEpochMillis(FhirDate.startIn(UTC, date)),
          end: DateTime.toEpochMillis(FhirDate.endIn(UTC, date)),
        }).toEqual({ start, end: nextStart - 1 })
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('property: at a fixed offset, the span is the UTC one moved back by the offset', () => {
    fc.assert(
      fc.property(
        dateWithUtcSpanArb,
        fc.integer({ min: -12 * 4, max: 14 * 4 }),
        ({ date, start, nextStart }, quarterHours) => {
          const offsetMillis = quarterHours * 15 * 60 * 1000
          const timeZone = DateTime.zoneMakeOffset(offsetMillis)
          expect({
            start: DateTime.toEpochMillis(FhirDate.startIn(timeZone, date)),
            end: DateTime.toEpochMillis(FhirDate.endIn(timeZone, date)),
          }).toEqual({ start: start - offsetMillis, end: nextStart - 1 - offsetMillis })
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test.each([
    // Winter: Toronto is five hours behind UTC.
    ['2026-01-15', '2026-01-15T05:00:00.000Z', '2026-01-16T04:59:59.999Z'],
    // The month the clocks go forward: it starts at -05:00 and ends at -04:00.
    ['2026-03', '2026-03-01T05:00:00.000Z', '2026-04-01T03:59:59.999Z'],
    // The day the clocks go forward is 23 hours long.
    ['2026-03-08', '2026-03-08T05:00:00.000Z', '2026-03-09T03:59:59.999Z'],
    ['2026', '2026-01-01T05:00:00.000Z', '2027-01-01T04:59:59.999Z'],
  ])('%j in Toronto runs from %s to %s', (wire, start, end) => {
    const date = fhirDate(wire)
    expect({
      start: DateTime.formatIso(FhirDate.startIn(TORONTO, date)),
      end: DateTime.formatIso(FhirDate.endIn(TORONTO, date)),
    }).toEqual({ start, end })
  })
})

describe('FhirDate.haveDayInCommon', () => {
  test.each([
    ['2026-03-31', '2026-03-31', true],
    ['2026', '2026-03-31', true],
    ['2026-03-31', '2026-03', true],
    ['2026-03-31', '2026-03-30', false],
    ['2026-04', '2026-03-31', false],
    ['2025', '2026', false],
  ])('%j and %j: %s', (first, second, expected) => {
    expect(FhirDate.haveDayInCommon(fhirDate(first), fhirDate(second))).toBe(expected)
  })
})
