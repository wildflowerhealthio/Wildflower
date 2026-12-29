import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, Duration, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { Derivation, SleepWindow } from '../index.ts'

const RUNS = numRunsFor({ base: 200 })

const ZONE = Derivation.ASSUMED_ZONE

/** New York's wall clock at `instant`, by the platform's own time zone data: `2026-12-26T20:00`. */
const newYorkWallClockOf = (instant: DateTime.Utc): string => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(DateTime.toDateUtc(instant))
      .map(({ type, value }) => [type, value])
  )
  return `${parts['year']}-${parts['month']}-${parts['day']}T${parts['hour']}:${parts['minute']}`
}

/** The date `days` after `day`: `2026-12-25` for `2026-12-26` and -1. */
const dateAfter = (day: string, days: number): string =>
  DateTime.formatIsoDateUtc(DateTime.add(DateTime.unsafeMake(`${day}T12:00:00Z`), { days }))

/** Instants from 2025 to 2028, to the minute, both changes of the clocks in each year among them. */
const instantArb: fc.Arbitrary<DateTime.Utc> = fc
  .integer({
    min: DateTime.toEpochMillis(DateTime.unsafeMake('2025-01-01T00:00:00Z')) / 60_000,
    max: DateTime.toEpochMillis(DateTime.unsafeMake('2028-12-31T00:00:00Z')) / 60_000,
  })
  .map((minute) => DateTime.unsafeMake(minute * 60_000))

const hoursLongOf = ({ start, end }: SleepWindow.Interval): number =>
  Duration.toHours(DateTime.distanceDuration(start, end))

describe('SleepWindow', () => {
  it('should put each instant in one window, whose edges are 20:00 and 12:00 on its day as New York reads them', () => {
    fc.assert(
      fc.property(instantArb, (instant) => {
        const window = SleepWindow.containing(ZONE)(instant)
        const [startDay, startTime, endDay, endTime] =
          window.part === 'night'
            ? [dateAfter(window.day, -1), '20:00', window.day, '12:00']
            : [window.day, '12:00', window.day, '20:00']
        expect({
          startsByIt: DateTime.lessThanOrEqualTo(window.start, instant),
          endsAfterIt: DateTime.greaterThan(window.end, instant),
          start: newYorkWallClockOf(window.start),
          end: newYorkWallClockOf(window.end),
        }).toEqual({
          startsByIt: true,
          endsAfterIt: true,
          start: `${startDay}T${startTime}`,
          end: `${endDay}T${endTime}`,
        })
      }),
      { numRuns: RUNS }
    )
  })

  it('should have each window begin where the one before it ends, a night after each daytime', () => {
    fc.assert(
      fc.property(instantArb, (instant) => {
        const window = SleepWindow.containing(ZONE)(instant)
        const next = SleepWindow.following(ZONE)(window)
        expect({
          sameAtItsStart: SleepWindow.containing(ZONE)(window.start),
          containingItsEnd: SleepWindow.containing(ZONE)(window.end),
          nextStart: next.start,
          nextPart: next.part,
          nextDay: next.day,
        }).toEqual({
          sameAtItsStart: window,
          containingItsEnd: next,
          nextStart: window.end,
          nextPart: window.part === 'night' ? 'daytime' : 'night',
          nextDay: window.part === 'night' ? window.day : dateAfter(window.day, 1),
        })
      }),
      { numRuns: RUNS }
    )
  })

  it('should make a night 16 hours long, 15 across the spring change and 17 across the fall one, and a daytime 8', () => {
    const windowAt = (iso: string): SleepWindow.Type =>
      SleepWindow.containing(ZONE)(DateTime.unsafeMake(iso))
    expect(
      [
        windowAt('2026-12-26T03:00:00-05:00'),
        windowAt('2026-03-08T03:00:00-04:00'),
        windowAt('2026-11-01T03:00:00-05:00'),
        windowAt('2026-03-08T15:00:00-04:00'),
        windowAt('2026-11-01T15:00:00-05:00'),
      ].map((window) => [window.day, window.part, hoursLongOf(window)])
    ).toEqual([
      ['2026-12-26', 'night', 16],
      ['2026-03-08', 'night', 15],
      ['2026-11-01', 'night', 17],
      ['2026-03-08', 'daytime', 8],
      ['2026-11-01', 'daytime', 8],
    ])
  })

  it('should split an interval at the window edges it crosses, losing and adding no time', () => {
    fc.assert(
      fc.property(instantArb, fc.integer({ min: 1, max: 4 * 24 * 60 }), (start, lengthMinutes) => {
        const interval = { start, end: DateTime.add(start, { minutes: lengthMinutes }) }
        const parts = SleepWindow.split(ZONE)(interval)
        expect({
          minutes: Math.round(
            parts.reduce((total, { within }) => total + hoursLongOf(within), 0) * 60
          ),
          eachWithinItsWindow: parts.map(
            ({ window, within }) =>
              DateTime.lessThanOrEqualTo(window.start, within.start) &&
              DateTime.lessThan(within.start, within.end) &&
              DateTime.lessThanOrEqualTo(within.end, window.end)
          ),
          windows: parts.map(({ window }) => window),
        }).toEqual({
          minutes: lengthMinutes,
          eachWithinItsWindow: parts.map(() => true),
          windows: parts.map(({ within }) => SleepWindow.containing(ZONE)(within.start)),
        })
      }),
      { numRuns: RUNS }
    )
  })
})
