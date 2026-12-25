import { WorkoutProcedure } from '@wildflowerhealthio/strength-core-js'
import { Array as Arr, DateTime } from 'effect'

import { type LiftAttempt, loadValueOf } from './lift-progress.ts'

/** The box a chart draws its points in, in SVG user units. */
interface PlotArea {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
}

/** An attempt placed in a plot area. */
interface PlacedAttempt {
  readonly liftAttempt: LiftAttempt
  readonly x: number
  readonly y: number
}

/** When an attempt's workout started, in epoch milliseconds. */
const startMillisOf = (liftAttempt: LiftAttempt): number =>
  DateTime.toEpochMillis(WorkoutProcedure.startOf(liftAttempt.attempt.workoutProcedure))

/**
 * A run's attempts placed in `plotArea`: x by when the workout started, from
 * the first workout at the left edge to the latest at the right (a lone one in
 * the middle), so a break from lifting shows as a gap; y by load, linear from
 * 0 at the bottom edge to `loadAtTop` at the top.
 *
 * @remarks
 * The scale starts at 0 because a load is an amount lifted: a climb from 45 lb
 * to 90 lb is drawn as the doubling it is, and a deload drops by its true
 * share. Points are joined straight, never smoothed.
 */
const placedAttemptsOf = ({
  plotArea,
  loadAtTop,
  unitRun,
}: {
  readonly plotArea: PlotArea
  readonly loadAtTop: number
  readonly unitRun: Arr.NonEmptyReadonlyArray<LiftAttempt>
}): Arr.NonEmptyArray<PlacedAttempt> => {
  const firstMillis = startMillisOf(Arr.headNonEmpty(unitRun))
  const spanMillis = startMillisOf(Arr.lastNonEmpty(unitRun)) - firstMillis
  const width = plotArea.right - plotArea.left
  const height = plotArea.bottom - plotArea.top
  return Arr.map(unitRun, (liftAttempt) => ({
    liftAttempt,
    x:
      spanMillis === 0
        ? plotArea.left + width / 2
        : plotArea.left + (width * (startMillisOf(liftAttempt) - firstMillis)) / spanMillis,
    y: plotArea.bottom - (height * loadValueOf(liftAttempt)) / loadAtTop,
  }))
}

/** The heaviest load of a run. */
const heaviestLoadValueOf = (unitRun: Arr.NonEmptyReadonlyArray<LiftAttempt>): number =>
  Math.max(...unitRun.map(loadValueOf))

/**
 * Round gridline values from 0 up to just above `heaviest`: at most five
 * steps of 1, 2, 2.5 or 5 times a power of ten (`[0, 50, 100, 150]` for 135).
 * A heaviest load of 0 still gets one step, so the scale has a height.
 */
const gridLoadValuesOf = (heaviest: number): Arr.NonEmptyArray<number> => {
  const roughStep = Math.max(heaviest, 1) / 5
  const magnitude = 10 ** Math.floor(Math.log10(roughStep))
  const step =
    [1, 2, 2.5, 5]
      .map((multiple) => multiple * magnitude)
      .find((candidate) => candidate >= roughStep) ?? 10 * magnitude
  const steps = Math.max(1, Math.ceil(heaviest / step))
  return Arr.makeBy(steps + 1, (index) => index * step)
}

/** A polyline's `points` through the placed attempts, in order. */
const polylinePointsOf = (placedAttempts: readonly PlacedAttempt[]): string =>
  placedAttempts.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')

export { gridLoadValuesOf, heaviestLoadValueOf, placedAttemptsOf, polylinePointsOf }
export type { PlacedAttempt, PlotArea }
