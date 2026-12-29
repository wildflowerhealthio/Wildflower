import { Duration, type DateTime } from 'effect'

import type * as ValueAxis from './value-axis.ts'

/**
 * One reading, by how long after its series' zero it was taken.
 *
 * `value` is `null` where a reading was due and there is none: the line breaks
 * there rather than running straight across the gap.
 */
interface Point {
  readonly elapsed: Duration.Duration
  readonly value: number | null
}

/**
 * A line of readings placed by the time since a zero of its own, so that
 * several can be laid over one another and their shapes compared: the same
 * measurement in each repetition, round or day.
 *
 * - `id`: tells it apart from the series it is drawn with.
 * - `points`: sorted ascending by `elapsed`; empty where nothing was measured.
 */
interface RelativeTimeSeries {
  readonly id: string
  readonly label: string
  readonly points: readonly Point[]
}

/** Readings at instants as a series' points, by the time since `zero`; `null` for one that is missing. */
const pointsSince = (
  zero: DateTime.Utc,
  readings: readonly { readonly time: DateTime.Utc; readonly value: number | null }[]
): readonly Point[] =>
  readings.map(({ time, value }) => ({
    elapsed: Duration.millis(time.epochMillis - zero.epochMillis),
    value,
  }))

/**
 * The lowest and highest reading of all of `seriesList`, gaps passed over.
 *
 * @returns `null` when there is no reading
 */
const valueExtentOf = (seriesList: readonly RelativeTimeSeries[]): ValueAxis.Domain | null => {
  const values = seriesList.flatMap(({ points }) =>
    points.flatMap(({ value }) => (value === null ? [] : [value]))
  )
  return values.length === 0 ? null : [Math.min(...values), Math.max(...values)]
}

/** The time from zero to the last point of any of `seriesList`; zero when there is none. */
const longestElapsedOf = (seriesList: readonly RelativeTimeSeries[]): Duration.Duration =>
  seriesList
    .flatMap(({ points }) => points.map(({ elapsed }) => elapsed))
    .reduce(Duration.max, Duration.zero)

export { longestElapsedOf, pointsSince, valueExtentOf }
export type { Point, RelativeTimeSeries }
