import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Duration, FastCheck as fc } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as RelativeTimeAxis from './relative-time-axis.ts'

describe('RelativeTimeAxis.ticksUpTo', () => {
  test('starts at zero, evenly, within the time and never past the count, with a second tick to read it by', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 3, max: 12 }),
        (longestSeconds, maxTicks) => {
          const ticks = RelativeTimeAxis.ticksUpTo(Duration.seconds(longestSeconds), maxTicks).map(
            Duration.toSeconds
          )
          expect(ticks[0]).toBe(0)
          expect(ticks.length).toBeLessThanOrEqual(maxTicks)
          expect(ticks.length).toBeGreaterThanOrEqual(2)
          expect(ticks.at(-1)).toBeLessThanOrEqual(longestSeconds)
          const [, step = 0] = ticks
          expect(ticks).toEqual(ticks.map((_, index) => index * step))
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('reads as a clock does', () => {
    const read = (seconds: number): readonly string[] =>
      RelativeTimeAxis.ticksUpTo(Duration.seconds(seconds), 4).map(RelativeTimeAxis.format)
    expect([read(40), read(185), read(3600)]).toEqual([
      ['0:00', '0:15', '0:30'],
      ['0:00', '1:00', '2:00', '3:00'],
      ['0:00', '30:00', '1:00:00'],
    ])
  })
})
