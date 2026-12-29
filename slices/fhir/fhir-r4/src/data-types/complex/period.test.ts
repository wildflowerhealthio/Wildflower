import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, DateTime, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as Period from './period.ts'

const decode = Schema.decodeUnknownSync(Period.Schema)
const encode = Schema.encodeSync(Period.Schema)
const at = (iso: string): DateTime.Utc => DateTime.unsafeMake(iso)
const UTC = DateTime.zoneMakeOffset(0)
const TORONTO = DateTime.zoneUnsafeMakeNamed('America/Toronto')

describe('FhirR4Period', () => {
  test('property: FHIR encode-decode round-trip', () => {
    fc.assert(
      fc.property(Arbitrary.make(Period.Schema), (period) => {
        const fhir = Schema.encodeSync(Period.Schema)(period)
        const decoded = Schema.decodeSync(Period.Schema)(fhir)
        expect(decoded).toSchemaEqual(Period.Schema, period)
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test.each([
    { start: '2026-03-31', end: '2026-03-31' },
    { start: '2026-03', end: '2026' },
    { start: '2026-03-05T19:00:00.000-05:00', end: '2026-03-31' },
    { start: '2026', end: '2026-03-31T13:00:00.000Z' },
  ])('a period written $start to $end re-encodes as written', (wire) => {
    expect(encode(decode(wire))).toMatchObject(wire)
  })

  test('rejects an end that is not a dateTime', () => {
    expect(() => decode({ end: 'not a date' })).toThrow()
  })
})

describe('Period.startIn and endIn', () => {
  test.each([
    ['2026-03-31', '2026-03-31T23:59:59.999Z'],
    ['2026-03', '2026-03-31T23:59:59.999Z'],
    ['2026-02', '2026-02-28T23:59:59.999Z'],
    ['2024-02', '2024-02-29T23:59:59.999Z'],
    ['2026', '2026-12-31T23:59:59.999Z'],
    ['2026-03-31T09:00:00-04:00', '2026-03-31T13:00:00.000Z'],
  ])('an end written %s ends, in UTC, at %s', (end, lastInstant) => {
    expect(Period.endIn(UTC, decode({ end }))).toEqual(Option.some(at(lastInstant)))
  })

  test('a period dated by days alone covers those days in the zone it is read in', () => {
    const period = decode({ start: '2026-01-15', end: '2026-01-16' })
    expect({
      utc: [Period.startIn(UTC, period), Period.endIn(UTC, period)],
      toronto: [Period.startIn(TORONTO, period), Period.endIn(TORONTO, period)],
    }).toEqual({
      utc: [Option.some(at('2026-01-15T00:00:00Z')), Option.some(at('2026-01-16T23:59:59.999Z'))],
      toronto: [
        Option.some(at('2026-01-15T05:00:00Z')),
        Option.some(at('2026-01-17T04:59:59.999Z')),
      ],
    })
  })

  test('a period that states neither end has neither', () => {
    expect([Period.startIn(UTC, decode({})), Period.endIn(UTC, decode({}))]).toEqual([
      Option.none(),
      Option.none(),
    ])
  })
})

describe('Period.isInOrder', () => {
  test.each([
    ['two days in order', { start: '2026-03-01', end: '2026-03-02' }, true],
    ['a time and the month it falls in', { start: '2026-03-05T10:00:00Z', end: '2026-03' }, true],
    ['one instant', { start: '2026-03-01T00:00:00Z', end: '2026-03-01T00:00:00Z' }, true],
    [
      'an evening behind UTC and its day alone',
      { start: '2026-03-05T22:00:00-05:00', end: '2026-03-05' },
      true,
    ],
    [
      'an evening behind UTC that falls on midnight UTC, and its day alone',
      { start: '2026-03-05T19:00:00-05:00', end: '2026-03-05' },
      true,
    ],
    ['a start alone', { start: '2026-03-02' }, true],
    ['an end alone', { end: '2026-03-02' }, true],
    ['a day after the month it ends in', { start: '2026-04-01', end: '2026-03' }, false],
    ['a day alone after the day it ends on', { start: '2026-03-06', end: '2026-03-05' }, false],
    [
      'a time after its end day in every zone',
      { start: '2026-03-07T00:00:01Z', end: '2026-03-05' },
      false,
    ],
  ])('%s: %j', (_case, wire, expected) => {
    expect(Period.isInOrder(decode(wire))).toBe(expected)
  })
})
