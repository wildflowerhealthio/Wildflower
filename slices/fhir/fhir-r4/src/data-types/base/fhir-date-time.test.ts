import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, DateTime, FastCheck as fc, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as FhirDateTime from './fhir-date-time.ts'
import { DateTimeSchema } from './primitives.ts'

const fhirDateTime = Schema.decodeSync(DateTimeSchema)
const encode = Schema.encodeSync(DateTimeSchema)
const UTC = DateTime.zoneMakeOffset(0)
const TORONTO = DateTime.zoneUnsafeMakeNamed('America/Toronto')

describe('DateTimeSchema', () => {
  test.each(['2026', '2026-03', '2026-03-31'])('keeps the date alone %j a date alone', (wire) => {
    const decoded = fhirDateTime(wire)
    expect({ decoded, encoded: encode(decoded) }).toEqual({ decoded: wire, encoded: wire })
  })

  test.each([
    ['2026-03-31T09:00:00Z', '2026-03-31T09:00:00.000Z'],
    ['2026-03-31T09:00:00.25Z', '2026-03-31T09:00:00.250Z'],
    ['2026-03-31T09:00:00-04:00', '2026-03-31T09:00:00.000-04:00'],
    ['2026-03-31T23:30:00+05:30', '2026-03-31T23:30:00.000+05:30'],
    ['2026-03-31T09:00:00+00:00', '2026-03-31T09:00:00.000+00:00'],
  ])('keeps the offset of %j: it encodes as %j', (wire, encoded) => {
    expect(encode(fhirDateTime(wire))).toBe(encoded)
  })

  test.each([
    ['no offset, in UTC', '2026-03-31T09:00:00', '2026-03-31T09:00:00.000Z'],
    ['no seconds', '2026-03-31T09:00Z', '2026-03-31T09:00:00.000Z'],
    ['an offset and no seconds', '2026-03-31T09:00-04:00', '2026-03-31T13:00:00.000Z'],
    ['a space for the T', '2026-03-31 09:00:00Z', '2026-03-31T09:00:00.000Z'],
  ])('reads a time with %s, which R4 forbids', (_case, wire, encoded) => {
    expect(encode(fhirDateTime(wire))).toBe(encoded)
  })

  test('an instant written at an offset is the instant it names, with its own clock reading', () => {
    const decoded = fhirDateTime('2026-03-31T22:00:00-04:00')
    expect(
      DateTime.isDateTime(decoded) && {
        instant: DateTime.formatIso(decoded),
        clock: DateTime.formatIsoDate(decoded),
      }
    ).toEqual({ instant: '2026-04-01T02:00:00.000Z', clock: '2026-03-31' })
  })

  test.each([
    ['a time on a day the month does not have', '2026-02-30T09:00:00Z'],
    ['a month the year does not have', '2026-13'],
    ['no date at all', 'yesterday'],
  ])('refuses %s', (_case, wire) => {
    expect(Schema.decodeUnknownOption(DateTimeSchema)(wire)._tag).toBe('None')
  })

  test('property: a value encodes to text that decodes to an equal value', () => {
    fc.assert(
      fc.property(Arbitrary.make(DateTimeSchema), (dateTime) => {
        expect(fhirDateTime(encode(dateTime))).toEqual(dateTime)
      }),
      { numRuns: numRunsFor({ base: 200 }) }
    )
  })
})

describe('FhirDateTime.startIn and endIn', () => {
  test('an instant is its own start and end in any zone', () => {
    const instant = fhirDateTime('2026-03-31T22:00:00-04:00')
    expect([
      FhirDateTime.startIn(UTC, instant),
      FhirDateTime.endIn(UTC, instant),
      FhirDateTime.startIn(TORONTO, instant),
      FhirDateTime.endIn(TORONTO, instant),
    ]).toEqual(Array.from({ length: 4 }, () => DateTime.unsafeMake('2026-04-01T02:00:00Z')))
  })

  test('a date alone covers its day, month or year in the zone it is read in', () => {
    const month = fhirDateTime('2026-01')
    expect({
      utc: [FhirDateTime.startIn(UTC, month), FhirDateTime.endIn(UTC, month)],
      toronto: [FhirDateTime.startIn(TORONTO, month), FhirDateTime.endIn(TORONTO, month)],
    }).toEqual({
      utc: [
        DateTime.unsafeMake('2026-01-01T00:00:00Z'),
        DateTime.unsafeMake('2026-01-31T23:59:59.999Z'),
      ],
      toronto: [
        DateTime.unsafeMake('2026-01-01T05:00:00Z'),
        DateTime.unsafeMake('2026-02-01T04:59:59.999Z'),
      ],
    })
  })
})

describe('FhirDateTime.mayBeOnOrBefore', () => {
  test.each([
    ['a time and the day it falls on', '2026-03-01T09:00:00Z', '2026-03-01', true],
    ['the day and a time that falls on it', '2026-03-01', '2026-03-01T09:00:00Z', true],
    [
      'an evening behind UTC and its day alone, on midnight UTC',
      '2026-03-05T19:00:00-05:00',
      '2026-03-05',
      true,
    ],
    ['an evening behind UTC and its day alone', '2026-03-05T22:00:00-05:00', '2026-03-05', true],
    ['a day alone and its morning ahead of UTC', '2026-03-05', '2026-03-05T08:00:00+10:00', true],
    ['a time and the month it falls in', '2026-03-10T09:00:00Z', '2026-03', true],
    ['a time and the year it falls in', '2026-03-10T09:00:00Z', '2026', true],
    ['a month and a day in it', '2026-03', '2026-03-05', true],
    ['a day and the month it is in', '2026-03-05', '2026-03', true],
    ['a time and a day alone over in every zone', '2026-03-07T00:00:01Z', '2026-03-05', false],
    ['a time and the month before it', '2026-03-10T09:00:00Z', '2026-02', false],
    ['a day alone and a time before it in every zone', '2026-03-05', '2026-03-04T09:59:59Z', false],
    ['a day alone and the day before it alone', '2026-03-02', '2026-03-01', false],
    ['a month and a day before it', '2026-04', '2026-03-31', false],
    ['a time and an earlier time', '2026-03-01T10:00:00Z', '2026-03-01T09:00:00Z', false],
    [
      'a time and an earlier time at another offset',
      '2026-03-01T10:00:00-05:00',
      '2026-03-01T14:59:59Z',
      false,
    ],
    ['one time', '2026-03-01T10:00:00Z', '2026-03-01T10:00:00Z', true],
    ['one time at two offsets', '2026-03-01T10:00:00-05:00', '2026-03-01T15:00:00Z', true],
    [
      'a time on midnight UTC and a later time',
      '2026-03-06T00:00:00Z',
      '2026-03-06T00:00:01Z',
      true,
    ],
    [
      'a time on midnight UTC and an earlier time',
      '2026-03-06T00:00:00Z',
      '2026-03-05T23:59:59Z',
      false,
    ],
  ])('%s', (_case, first, second, expected) => {
    expect(FhirDateTime.mayBeOnOrBefore(fhirDateTime(first), fhirDateTime(second))).toBe(expected)
  })

  test('property: two instants are in order exactly when the first is not after the second', () => {
    const instantArb = Arbitrary.make(DateTimeSchema).filter(DateTime.isDateTime)
    fc.assert(
      fc.property(instantArb, instantArb, (first, second) => {
        expect(FhirDateTime.mayBeOnOrBefore(first, second)).toBe(
          DateTime.toEpochMillis(first) <= DateTime.toEpochMillis(second)
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})
