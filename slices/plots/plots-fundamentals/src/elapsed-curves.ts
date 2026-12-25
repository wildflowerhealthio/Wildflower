import { Duration, type DateTime } from 'effect'

import * as ValueAxis from './value-axis.ts'

/**
 * One reading of a curve, by how long after the curve's zero it was taken.
 *
 * `value` is `null` where a reading was due and there is none: the line breaks
 * there rather than running straight across the gap.
 */
interface ElapsedPoint {
  readonly elapsed: Duration.Duration
  readonly value: number | null
}

/** One of the things compared, in every panel: a repetition, a round, a day. */
interface Member {
  readonly id: string
  readonly label: string
}

/** A member's readings in one panel. */
interface ElapsedCurve {
  /** The {@link Member} it is of. */
  readonly memberId: string
  /** Sorted ascending by `elapsed`. */
  readonly points: readonly ElapsedPoint[]
}

/** The curves that share a zero: "during" from the start of each member, or "after" from its end. */
interface Panel {
  readonly id: string
  readonly title: string
  readonly curves: readonly ElapsedCurve[]
}

/**
 * The same measurement taken over again, its takes laid over one another by
 * the time elapsed since each began, so their shapes can be compared: a ramp
 * up, a recovery.
 *
 * - `unit`: as `PointSeries`' is.
 * - `members`: in their own order, which is what their colours say.
 * - `panels`: each with its own zero, all on one value axis.
 */
interface ElapsedCurves {
  readonly label: string
  readonly unit: string | null
  readonly members: readonly Member[]
  readonly panels: readonly Panel[]
}

/** Readings at instants as a curve's points, `zero` its beginning; `null` for one that is missing. */
const pointsFrom = (
  zero: DateTime.Utc,
  points: readonly { readonly time: DateTime.Utc; readonly value: number | null }[]
): readonly ElapsedPoint[] =>
  points.map(({ time, value }) => ({
    elapsed: Duration.millis(time.epochMillis - zero.epochMillis),
    value,
  }))

/** Every reading of `panels`, gaps left out. */
const valuesOf = (panels: readonly Panel[]): readonly number[] =>
  panels.flatMap(({ curves }) =>
    curves.flatMap(({ points }) => points.flatMap(({ value }) => (value === null ? [] : [value])))
  )

/** Whether any panel has a reading. */
const hasReadings = ({ panels }: ElapsedCurves): boolean => valuesOf(panels).length > 0

/**
 * The one value domain all of `panels` are drawn on, fitted around their
 * readings: a height means the same in each. `[0, 1]` when there is none.
 */
const valueDomainOf = (panels: readonly Panel[], tickCount: number): ValueAxis.Domain => {
  const values = valuesOf(panels)
  return values.length === 0
    ? [0, 1]
    : ValueAxis.niceDomain(Math.min(...values), Math.max(...values), tickCount)
}

/** How long the longest curve of `panel` runs; zero when it has none. */
const longestOf = ({ curves }: Panel): Duration.Duration =>
  curves
    .flatMap(({ points }) => points.map(({ elapsed }) => elapsed))
    .reduce(Duration.max, Duration.zero)

/** The seconds between ticks a clock is read at, none over 3 times the one before ({@link ticksUpTo}). */
const CLOCK_STEPS_SECONDS: readonly number[] = [
  1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600,
]

/**
 * Where an elapsed-time axis up to `longest` is ticked: from zero, at the
 * finest step a clock is read at that gives at most `maxTicks`.
 *
 * @param maxTicks - At least 3, which always leaves a second tick to read the
 *   scale by once `longest` is a second or more
 * @returns Past the coarsest step, whole numbers of hours apart
 */
const ticksUpTo = (longest: Duration.Duration, maxTicks: number): readonly Duration.Duration[] => {
  const seconds = Duration.toSeconds(longest)
  const fits = (step: number): boolean => Math.floor(seconds / step) + 1 <= maxTicks
  const hours = Math.max(1, Math.ceil(seconds / 3600 / (maxTicks - 1)))
  const step = CLOCK_STEPS_SECONDS.find(fits) ?? hours * 3600
  return Array.from({ length: Math.floor(seconds / step) + 1 }, (_, index) =>
    Duration.seconds(index * step)
  )
}

/** An elapsed time as a clock reads it, to the second: `"0:45"`, `"3:05"` or `"1:02:00"`. */
const formatElapsed = (elapsed: Duration.Duration): string => {
  const wholeSeconds = Math.round(Duration.toSeconds(elapsed))
  const hours = Math.floor(wholeSeconds / 3600)
  const minutes = Math.floor((wholeSeconds % 3600) / 60)
  const seconds = String(wholeSeconds % 60).padStart(2, '0')
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`
}

/**
 * How far along its members' order the member at `index` is: 0 the first, 1
 * the last, evenly between; 1 for a member alone.
 */
const orderFractionOf = (members: readonly Member[], index: number): number =>
  members.length <= 1 ? 1 : index / (members.length - 1)

export {
  formatElapsed,
  hasReadings,
  longestOf,
  orderFractionOf,
  pointsFrom,
  ticksUpTo,
  valueDomainOf,
}
export type { ElapsedCurve, ElapsedCurves, ElapsedPoint, Member, Panel }
