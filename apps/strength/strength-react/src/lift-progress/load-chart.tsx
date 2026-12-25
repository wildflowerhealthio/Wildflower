import { Load } from '@wildflowerhealthio/strength-core-js'
import { Array as Arr, Option } from 'effect'
import type { JSX } from 'react'

import { formatLoad, formatLoadAmount, formatUnit } from '../load-format.ts'
import { AttemptMark } from './attempt-mark.tsx'
import { isMet, type LiftAttempt, loadOf, peakBetweenOf } from './lift-progress.ts'
import {
  gridLoadValuesOf,
  heaviestLoadValueOf,
  type PlacedAttempt,
  placedAttemptsOf,
  polylinePointsOf,
} from './load-scale.ts'
import { workoutDateOf } from './workout-dates.ts'
import styles from './load-chart.module.css'

/** The chart's drawing size in SVG user units: a phone's width, scaled to fit the row. */
const WIDTH = 340
const HEIGHT = 176
const PLOT_AREA = { left: 40, right: WIDTH - 14, top: 24, bottom: HEIGHT - 26 }
/** How near an edge a point label turns to read inward rather than centred. */
const LABEL_EDGE = 28

/** A mark's radius: 4, shrinking as attempts crowd together so neighbours do not cover each other. */
const markRadiusOf = (attemptCount: number): number =>
  attemptCount <= 1
    ? 4
    : Math.min(4, Math.max(2.5, (PLOT_AREA.right - PLOT_AREA.left) / (attemptCount - 1) / 2.5))

/** Where a point's label anchors: inward at either edge, centred elsewhere. */
const labelAnchorOf = (x: number): 'start' | 'middle' | 'end' => {
  if (x - PLOT_AREA.left < LABEL_EDGE) return 'start'
  if (PLOT_AREA.right - x < LABEL_EDGE) return 'end'
  return 'middle'
}

/** The least room between a point and the baseline for its label to sit below it. */
const ROOM_BELOW = 20

/**
 * Whether a point's label sits below it rather than above: when the line
 * from its neighbour comes from above, so the label above would sit on the
 * line, and there is room above the baseline.
 */
const labelsBelow = ({
  placed,
  neighbour,
}: {
  readonly placed: PlacedAttempt
  readonly neighbour: Option.Option<PlacedAttempt>
}): boolean =>
  PLOT_AREA.bottom - placed.y >= ROOM_BELOW &&
  neighbour.pipe(Option.exists((other) => other.y < placed.y))

/** What the chart says to a screen reader: the first, peak and latest loads, and the failures. */
const summaryOf = ({
  exerciseName,
  unitRun,
}: {
  readonly exerciseName: string
  readonly unitRun: Arr.NonEmptyReadonlyArray<LiftAttempt>
}): string => {
  const first = Arr.headNonEmpty(unitRun)
  const latest = Arr.lastNonEmpty(unitRun)
  const failedCount = unitRun.filter((liftAttempt) => !isMet(liftAttempt)).length
  const span =
    unitRun.length === 1
      ? `${formatLoad(loadOf(first))} on ${workoutDateOf(first, { withYear: true })}`
      : `from ${formatLoad(loadOf(first))} on ${workoutDateOf(first, { withYear: true })} to ${formatLoad(loadOf(latest))} on ${workoutDateOf(latest, { withYear: true })}`
  const peak = peakBetweenOf(unitRun).pipe(
    Option.map(
      (liftAttempt) =>
        `, peaking at ${formatLoad(loadOf(liftAttempt))} on ${workoutDateOf(liftAttempt, { withYear: true })}`
    ),
    Option.getOrElse(() => '')
  )
  return `${exerciseName} load ${span}${peak}; ${failedCount} of ${unitRun.length} attempts failed.`
}

/**
 * A lift's load over a run of one unit, large: one point per attempt, x by
 * the date its workout started and y by the load it was judged at, from 0;
 * met attempts are dots and failed ones rings; the first, peak and latest
 * loads are labelled. The list beside it is its full reading.
 */
const LoadChart = ({
  exerciseName,
  unitRun,
}: {
  readonly exerciseName: string
  readonly unitRun: Arr.NonEmptyReadonlyArray<LiftAttempt>
}): JSX.Element => {
  const gridLoadValues = gridLoadValuesOf(heaviestLoadValueOf(unitRun))
  const loadAtTop = Arr.lastNonEmpty(gridLoadValues)
  const placedAttempts = placedAttemptsOf({ plotArea: PLOT_AREA, loadAtTop, unitRun })
  const yOf = (loadValue: number): number =>
    PLOT_AREA.bottom - ((PLOT_AREA.bottom - PLOT_AREA.top) * loadValue) / loadAtTop
  const first = Arr.headNonEmpty(placedAttempts)
  const latest = Arr.lastNonEmpty(placedAttempts)
  const labelled: readonly { readonly placed: PlacedAttempt; readonly below: boolean }[] =
    Arr.dedupeWith(
      [
        {
          placed: first,
          below: labelsBelow({ placed: first, neighbour: Arr.get(placedAttempts, 1) }),
        },
        ...peakBetweenOf(unitRun).pipe(
          Option.flatMap((peak) =>
            Arr.findFirst(placedAttempts, ({ liftAttempt }) => liftAttempt === peak)
          ),
          Option.map((placed) => ({ placed, below: false })),
          Arr.fromOption
        ),
        {
          placed: latest,
          below: labelsBelow({
            placed: latest,
            neighbour: Arr.get(placedAttempts, placedAttempts.length - 2),
          }),
        },
      ],
      (one, other) => one.placed.liftAttempt === other.placed.liftAttempt
    )
  const radius = markRadiusOf(placedAttempts.length)
  return (
    <svg
      className={styles['load-chart']}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={summaryOf({ exerciseName, unitRun })}
    >
      <text className={styles['load-chart__axis-label']} x={0} y={10}>
        {formatUnit(Load.unitOf(loadOf(first.liftAttempt)))}
      </text>
      {gridLoadValues.map((loadValue) => (
        <g key={loadValue}>
          <line
            className={
              loadValue === 0 ? styles['load-chart__baseline'] : styles['load-chart__gridline']
            }
            x1={PLOT_AREA.left}
            x2={PLOT_AREA.right}
            y1={yOf(loadValue)}
            y2={yOf(loadValue)}
          />
          <text
            className={styles['load-chart__axis-label']}
            x={PLOT_AREA.left - 6}
            y={yOf(loadValue)}
            textAnchor="end"
            dominantBaseline="middle"
          >
            {formatLoadAmount(loadValue)}
          </text>
        </g>
      ))}
      <polyline className={styles['load-chart__line']} points={polylinePointsOf(placedAttempts)} />
      {placedAttempts.map(({ liftAttempt, x, y }) => (
        <AttemptMark
          key={liftAttempt.attempt.workoutProcedure.id}
          x={x}
          y={y}
          radius={radius}
          isMet={isMet(liftAttempt)}
        />
      ))}
      {labelled.map(({ placed: { liftAttempt, x, y }, below }) => (
        <text
          key={liftAttempt.attempt.workoutProcedure.id}
          className={styles['load-chart__point-label']}
          x={x}
          y={below ? y + radius + 5 : y - radius - 5}
          textAnchor={labelAnchorOf(x)}
          dominantBaseline={below ? 'hanging' : 'auto'}
        >
          {formatLoad(loadOf(liftAttempt))}
        </text>
      ))}
      {Arr.dedupeWith([first, latest], (one, other) => one.liftAttempt === other.liftAttempt).map(
        ({ liftAttempt, x }) => (
          <text
            key={liftAttempt.attempt.workoutProcedure.id}
            className={styles['load-chart__axis-label']}
            x={x}
            y={HEIGHT - 6}
            textAnchor={labelAnchorOf(x)}
          >
            {workoutDateOf(liftAttempt, { withYear: true })}
          </text>
        )
      )}
    </svg>
  )
}

export { LoadChart }
