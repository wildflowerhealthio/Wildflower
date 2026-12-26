import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, Duration, FastCheck as fc } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import * as RelativeTimeSeries from './relative-time-series.ts'

/** A series of `values`, one every 5 seconds from zero. */
const seriesOf = (values: readonly (number | null)[]): RelativeTimeSeries.RelativeTimeSeries => ({
  id: 'one',
  label: 'One',
  points: values.map((value, index) => ({ elapsed: Duration.seconds(5 * index), value })),
})

describe('RelativeTimeSeries.pointsSince', () => {
  test('places readings by the time since zero, whatever the date', () => {
    const zero = DateTime.unsafeMake('2026-12-25T23:59:50Z')
    expect(
      RelativeTimeSeries.pointsSince(zero, [
        { time: zero, value: 120 },
        { time: DateTime.add(zero, { seconds: 15 }), value: 110 },
      ]).map(({ elapsed, value }) => [Duration.toSeconds(elapsed), value])
    ).toEqual([
      [0, 120],
      [15, 110],
    ])
  })
})

describe('RelativeTimeSeries.valueExtentOf', () => {
  test('runs from the lowest to the highest reading of every series, passing over gaps', () => {
    const valuesArb = fc.array(fc.option(fc.integer({ min: 30, max: 220 })), { maxLength: 30 })
    fc.assert(
      fc.property(valuesArb, valuesArb, (first, second) => {
        const sorted = [...first, ...second]
          .filter((value) => value !== null)
          .toSorted((left, right) => left - right)
        expect(RelativeTimeSeries.valueExtentOf([seriesOf(first), seriesOf(second)])).toEqual(
          sorted.length === 0 ? null : [sorted[0], sorted.at(-1)]
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  test('is null for no series, and for gaps alone', () => {
    expect([[], [seriesOf([])], [seriesOf([null])]].map(RelativeTimeSeries.valueExtentOf)).toEqual([
      null,
      null,
      null,
    ])
  })
})

describe('RelativeTimeSeries.longestElapsedOf', () => {
  test('is the last point of the series that runs longest, zero with no point', () => {
    expect(
      [[seriesOf([90, 91]), seriesOf([90, 91, 92]), seriesOf([])], []].map((seriesList) =>
        Duration.toSeconds(RelativeTimeSeries.longestElapsedOf(seriesList))
      )
    ).toEqual([10, 0])
  })
})
