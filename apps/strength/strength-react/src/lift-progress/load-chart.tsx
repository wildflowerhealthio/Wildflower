import { LiftProgress } from '@wildflowerhealthio/strength-core'
import { Array as Arr } from 'effect'
import type { JSX } from 'react'

import { formatLoad, formatLoadAmount, formatUnit } from '../load-format.ts'
import { AttemptMark } from './attempt-mark.tsx'
import {
  gridLoadValuesOf,
  heaviestLoadValueOf,
  type LoadScale,
  type PlacedAttempt,
  placedAttemptsOf,
  pointLabelsOf,
  polylinePointsOf,
  yOfLoad,
} from './load-scale.ts'
import { workoutDateOf } from './workout-dates.ts'
import styles from './load-chart.module.css'

/** The chart's drawing size in SVG user units: a phone's width, scaled to fit the row. */
const WIDTH = 340
const HEIGHT = 176
const PLOT_AREA = { left: 40, right: WIDTH - 14, top: 24, bottom: HEIGHT - 26 }

/** A mark's radius: 4, shrinking as attempts crowd together so neighbours do not cover each other. */
const markRadiusOf = (attemptCount: number): number =>
  attemptCount <= 1
    ? 4
    : Math.min(4, Math.max(2.5, (PLOT_AREA.right - PLOT_AREA.left) / (attemptCount - 1) / 2.5))

/** A load as a chart's label says it. */
const loadLabelOf = (judgedAttempt: LiftProgress.JudgedAttempt): string =>
  formatLoad(LiftProgress.loadOf(judgedAttempt))

/** An attempt's load and date, as the chart's summary says it, e.g. `"45 lb on Sep 21, 2026"`. */
const loadOnDateOf = (judgedAttempt: LiftProgress.JudgedAttempt): string =>
  `${loadLabelOf(judgedAttempt)} on ${workoutDateOf(judgedAttempt, { withYear: true })}`

/** What the chart says to a screen reader: the first, peak and latest loads, and the failures. */
const summaryOf = ({
  exerciseName,
  unitRun,
}: {
  readonly exerciseName: string
  readonly unitRun: LiftProgress.UnitRun
}): string => {
  const first = Arr.headNonEmpty(unitRun)
  const latest = Arr.lastNonEmpty(unitRun)
  const peak = LiftProgress.peakOf(unitRun)
  const failedCount = unitRun.filter((judgedAttempt) => !LiftProgress.isMet(judgedAttempt)).length
  const span =
    unitRun.length === 1
      ? loadOnDateOf(first)
      : `from ${loadOnDateOf(first)} to ${loadOnDateOf(latest)}`
  const peakPart =
    LiftProgress.loadValueOf(peak) > LiftProgress.loadValueOf(first) &&
    LiftProgress.loadValueOf(peak) > LiftProgress.loadValueOf(latest)
      ? `, peaking at ${loadOnDateOf(peak)}`
      : ''
  return `${exerciseName} load ${span}${peakPart}; ${failedCount} of ${unitRun.length} attempts failed.`
}

/**
 * A lift's load over a run of one unit, large: one point per attempt, x by
 * the date its workout started and y by the load it was judged at, from 0;
 * met attempts are dots and failed ones rings; the latest load is labelled,
 * and the first and the peak when their labels have room (`pointLabelsOf`). The table
 * beside it is its full reading.
 */
const LoadChart = ({
  exerciseName,
  unitRun,
}: {
  readonly exerciseName: string
  readonly unitRun: LiftProgress.UnitRun
}): JSX.Element => {
  const gridLoadValues = gridLoadValuesOf(heaviestLoadValueOf(unitRun))
  const loadScale: LoadScale = { plotArea: PLOT_AREA, loadAtTop: Arr.lastNonEmpty(gridLoadValues) }
  const placedAttempts = placedAttemptsOf({ loadScale, unitRun })
  const markRadius = markRadiusOf(placedAttempts.length)
  const pointLabels = pointLabelsOf({
    plotArea: PLOT_AREA,
    markRadius,
    placedAttempts,
    labelText: loadLabelOf,
  })
  const firstPlaced = Arr.headNonEmpty(placedAttempts)
  const latestPlaced = Arr.lastNonEmpty(placedAttempts)
  const datedAttempts: readonly {
    readonly placed: PlacedAttempt
    readonly anchor: 'start' | 'middle' | 'end'
  }[] =
    firstPlaced.x === latestPlaced.x
      ? [{ placed: latestPlaced, anchor: 'middle' }]
      : [
          { placed: firstPlaced, anchor: 'start' },
          { placed: latestPlaced, anchor: 'end' },
        ]
  return (
    <svg
      className={styles['load-chart']}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={summaryOf({ exerciseName, unitRun })}
    >
      <text className={styles['load-chart__axis-label']} x={0} y={10}>
        {formatUnit(LiftProgress.unitOfRun(unitRun))}
      </text>
      {gridLoadValues.map((loadValue) => (
        <g key={loadValue}>
          <line
            className={
              loadValue === 0 ? styles['load-chart__baseline'] : styles['load-chart__gridline']
            }
            x1={PLOT_AREA.left}
            x2={PLOT_AREA.right}
            y1={yOfLoad(loadScale, loadValue)}
            y2={yOfLoad(loadScale, loadValue)}
          />
          <text
            className={styles['load-chart__axis-label']}
            x={PLOT_AREA.left - 6}
            y={yOfLoad(loadScale, loadValue)}
            textAnchor="end"
            dominantBaseline="middle"
          >
            {formatLoadAmount(loadValue)}
          </text>
        </g>
      ))}
      <polyline className={styles['load-chart__line']} points={polylinePointsOf(placedAttempts)} />
      {placedAttempts.map(({ judgedAttempt, x, y }) => (
        <AttemptMark
          key={LiftProgress.attemptIdOf(judgedAttempt)}
          x={x}
          y={y}
          radius={markRadius}
          isMet={LiftProgress.isMet(judgedAttempt)}
        />
      ))}
      {pointLabels.map(({ placed, text, x, y, anchor, below }) => (
        <text
          key={LiftProgress.attemptIdOf(placed.judgedAttempt)}
          className={styles['load-chart__point-label']}
          x={x}
          y={y}
          textAnchor={anchor}
          dominantBaseline={below ? 'hanging' : 'auto'}
        >
          {text}
        </text>
      ))}
      {datedAttempts.map(({ placed, anchor }) => (
        <text
          key={LiftProgress.attemptIdOf(placed.judgedAttempt)}
          className={styles['load-chart__axis-label']}
          x={placed.x}
          y={HEIGHT - 6}
          textAnchor={anchor}
        >
          {workoutDateOf(placed.judgedAttempt, { withYear: true })}
        </text>
      ))}
    </svg>
  )
}

export { LoadChart }
