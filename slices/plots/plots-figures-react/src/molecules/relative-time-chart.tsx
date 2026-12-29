import * as Plot from '@observablehq/plot'
import {
  RelativeTimeAxis,
  RelativeTimeSeries,
  ValueAxis,
} from '@wildflowerhealthio/plots-fundamentals'
import { Duration } from 'effect'
import { type JSX, useId, useMemo } from 'react'

import { seriesStrokeAt } from '../atoms/series-stroke.ts'
import { usePlot, usePlotContainer } from '../use-plot.ts'
import styles from './relative-time-chart.module.css'

const HEIGHT = 150

/** About how many value ticks the chart has room for. */
const VALUE_TICK_COUNT = 4

/** The least px between two time ticks, whose labels are up to `"1:02:00"`. */
const TIME_TICK_SPACING = 44

const MARGIN_LEFT = 30
const MARGIN_RIGHT = 8

interface RelativeTimeChartProps {
  readonly title: string
  /**
   * In their own order, which is what their colours say. Memoise it: a new
   * list redraws the figure.
   */
  readonly series: readonly RelativeTimeSeries.RelativeTimeSeries[]
  /** What every one of `series` is measured in. */
  readonly unit: string | null
  /**
   * The values the scale has to hold (`RelativeTimeSeries.valueExtentOf`): of
   * `series`, or of every chart's beside this one, so a height means the same
   * in each. Memoise it, as `series`.
   */
  readonly valueExtent: ValueAxis.Domain
}

/** A point as the figure draws it: its series beside it. */
interface DrawnPoint {
  readonly seriesId: string
  readonly seriesLabel: string
  readonly elapsedSeconds: number
  /** `NaN` in a gap, which breaks a Plot line. */
  readonly value: number
}

const drawnPointsOf = (
  seriesList: readonly RelativeTimeSeries.RelativeTimeSeries[]
): readonly DrawnPoint[] =>
  seriesList.flatMap(({ id, label, points }) =>
    points.map(({ elapsed, value }) => ({
      seriesId: id,
      seriesLabel: label,
      elapsedSeconds: Duration.toSeconds(elapsed),
      value: value ?? Number.NaN,
    }))
  )

const withUnit = (value: number, unit: string | null): string =>
  unit === null ? String(value) : `${value} ${unit}`

/** The figure's options: hairline value grid, a clock below, a line per series and a tip on the nearest reading. */
const makePlotOptions = (
  { title, series, unit, valueExtent: [lowest, highest] }: RelativeTimeChartProps,
  width: number
): Plot.PlotOptions => {
  const valueDomain = ValueAxis.niceDomain(lowest, highest, VALUE_TICK_COUNT)
  const valueTicks = [...ValueAxis.ticksFor(valueDomain, VALUE_TICK_COUNT)]
  const longest = RelativeTimeSeries.longestElapsedOf(series)
  const maxTimeTicks = Math.max(
    3,
    Math.floor((width - MARGIN_LEFT - MARGIN_RIGHT) / TIME_TICK_SPACING)
  )
  const points = drawnPointsOf(series)
  const readings = points.filter(({ value }) => !Number.isNaN(value))
  const place = {
    x: (point: DrawnPoint) => point.elapsedSeconds,
    y: (point: DrawnPoint) => point.value,
  }
  return {
    height: HEIGHT,
    marginLeft: MARGIN_LEFT,
    marginRight: MARGIN_RIGHT,
    marginTop: 8,
    marginBottom: 22,
    ariaLabel: title,
    // A chart of one instant still has a width.
    x: { domain: [0, Math.max(1, Duration.toSeconds(longest))] },
    y: { domain: valueDomain },
    color: {
      type: 'ordinal',
      domain: series.map(({ id }) => id),
      range: series.map((_, index) => seriesStrokeAt(index, series.length)),
    },
    marks: [
      Plot.gridY({ ticks: valueTicks, strokeOpacity: 0.12 }),
      Plot.axisY({ ticks: valueTicks, tickSize: 0, label: null }),
      Plot.axisX({
        ticks: RelativeTimeAxis.ticksUpTo(longest, maxTimeTicks).map(Duration.toSeconds),
        tickFormat: (seconds: number) => RelativeTimeAxis.format(Duration.seconds(seconds)),
        tickSize: 3,
        label: null,
      }),
      Plot.line(points, {
        ...place,
        z: (point: DrawnPoint) => point.seriesId,
        stroke: (point: DrawnPoint) => point.seriesId,
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
      Plot.dot(
        readings,
        Plot.pointer({ ...place, r: 4, fill: (point: DrawnPoint) => point.seriesId })
      ),
      Plot.tip(
        readings,
        Plot.pointer({
          ...place,
          // Centred over the reading: beside it, it runs off a phone's edge.
          anchor: 'bottom',
          title: ({ seriesLabel, elapsedSeconds, value }: DrawnPoint) =>
            `${seriesLabel}, ${RelativeTimeAxis.format(Duration.seconds(elapsedSeconds))}\n${withUnit(value, unit)}`,
          fill: 'var(--color-raised)',
          stroke: 'var(--color-divider)',
        })
      ),
    ],
  }
}

/**
 * Series laid over one another by the time since each one's zero, under a title
 * that says what the zero is.
 *
 * @remarks
 * The series are in an order, so their colour is one hue from faint to full,
 * and not a colour each: more than the four series colours fit, and a drift
 * from the first to the last can be seen. `SeriesLegend` says which is which.
 * Colour alone names nobody, so a caller with exact values to give puts them
 * in a table beside it.
 */
const RelativeTimeChart = ({
  title,
  series,
  unit,
  valueExtent,
}: RelativeTimeChartProps): JSX.Element => {
  const titleId = useId()
  const { containerRef, container, width } = usePlotContainer()
  const options = useMemo(
    () => makePlotOptions({ title, series, unit, valueExtent }, width),
    [title, series, unit, valueExtent, width]
  )
  usePlot(container, width, options)
  return (
    <figure className={styles['relative-time-chart']} aria-labelledby={titleId}>
      <figcaption id={titleId} className={styles['relative-time-chart__title']}>
        {title}
      </figcaption>
      <div ref={containerRef} className={styles['relative-time-chart__figure']} />
    </figure>
  )
}

export { RelativeTimeChart }
export type { RelativeTimeChartProps }
