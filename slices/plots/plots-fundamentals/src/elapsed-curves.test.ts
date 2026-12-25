import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, Duration, FastCheck as fc } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as ElapsedCurves from './elapsed-curves.ts'

const panelOf = (values: readonly (number | null)[]): ElapsedCurves.Panel => ({
  id: 'after',
  title: 'After',
  curves: [
    {
      memberId: 'one',
      points: values.map((value, index) => ({ elapsed: Duration.seconds(5 * index), value })),
    },
  ],
})

const RUNS = numRunsFor({ base: 100 })

describe('ElapsedCurves.pointsFrom', () => {
  test('places readings by the time since zero, whatever the date', () => {
    const zero = DateTime.unsafeMake('2026-12-25T23:59:50Z')
    expect(
      ElapsedCurves.pointsFrom(zero, [
        { time: zero, value: 120 },
        { time: DateTime.add(zero, { seconds: 15 }), value: 110 },
      ]).map(({ elapsed, value }) => [Duration.toSeconds(elapsed), value])
    ).toEqual([
      [0, 120],
      [15, 110],
    ])
  })
})

describe('ElapsedCurves.valueDomainOf', () => {
  test('holds every reading of every panel, and passes over gaps', () => {
    const valuesArb = fc.array(fc.option(fc.integer({ min: 30, max: 220 })), { maxLength: 30 })
    fc.assert(
      fc.property(valuesArb, valuesArb, (first, second) => {
        const [low, high] = ElapsedCurves.valueDomainOf([panelOf(first), panelOf(second)], 4)
        for (const value of [...first, ...second]) {
          if (value === null) continue
          expect(value).toBeGreaterThanOrEqual(low)
          expect(value).toBeLessThanOrEqual(high)
        }
        expect(high).toBeGreaterThan(low)
      }),
      { numRuns: RUNS }
    )
  })
})

describe('ElapsedCurves.ticksUpTo', () => {
  test('starts at zero, evenly, within the time and never past the count, with a second tick to read it by', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 3, max: 12 }),
        (longestSeconds, maxTicks) => {
          const ticks = ElapsedCurves.ticksUpTo(Duration.seconds(longestSeconds), maxTicks).map(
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
      { numRuns: RUNS }
    )
  })

  test('reads as a clock does', () => {
    const read = (seconds: number): readonly string[] =>
      ElapsedCurves.ticksUpTo(Duration.seconds(seconds), 4).map(ElapsedCurves.formatElapsed)
    expect([read(40), read(185), read(3600)]).toEqual([
      ['0:00', '0:15', '0:30'],
      ['0:00', '1:00', '2:00', '3:00'],
      ['0:00', '30:00', '1:00:00'],
    ])
  })
})

describe('ElapsedCurves.orderFractionOf', () => {
  test('runs from the first to the last, and a member alone is the last', () => {
    const members = ['a', 'b', 'c'].map((id) => ({ id, label: id }))
    expect(members.map((_, index) => ElapsedCurves.orderFractionOf(members, index))).toEqual([
      0, 0.5, 1,
    ])
    expect(ElapsedCurves.orderFractionOf(members.slice(0, 1), 0)).toBe(1)
  })
})

describe('ElapsedCurves.hasReadings', () => {
  test('is false for gaps alone', () => {
    const curvesOf = (panel: ElapsedCurves.Panel): ElapsedCurves.ElapsedCurves => ({
      label: 'Heart rate',
      unit: '/min',
      members: [{ id: 'one', label: 'One' }],
      panels: [panel],
    })
    expect(
      [[], [null], [null, 90]].map((values) => ElapsedCurves.hasReadings(curvesOf(panelOf(values))))
    ).toEqual([false, false, true])
  })
})
