import { walkthroughAnchor } from '@wildflowerhealthio/walkthrough-core'
import { DateTime } from 'effect'
import { type JSX, type PointerEvent, useCallback, useEffect, useMemo, useState } from 'react'

import { usePlot, usePlotContainer } from '@wildflowerhealthio/plots-figures-react'
import {
  Buckets,
  type ColourSlots,
  Crosshair,
  type Series,
  SpanSeries,
  type TimeDomain,
  ValueAxis,
} from '@wildflowerhealthio/plots-fundamentals'

import { MARGIN_TOP, bucketCountFor, chartOptions, crosshairHeightFor } from './chart-marks.ts'
import { CrosshairTooltip } from './crosshair-tooltip.tsx'
import { Legend } from './legend.tsx'
import { PlotsWalkthroughAnchor } from './walkthrough-anchors.ts'
import styles from './multi-axis-chart.module.css'

interface MultiAxisChartProps {
  /**
   * The point and level series to draw, in selection order, at most
   * `ValueAxis.CAP` of them; `ValueAxis.assign` puts them on their value
   * axes.
   */
  readonly series: readonly Series.ValueSeries[]
  /** Each series' palette index, kept by the page with `useColourSlots`. */
  readonly colours: ColourSlots.ColourSlots
  /**
   * The span series to draw as lanes under the time axis, in selection order,
   * at most `SpanSeries.LANE_CAP` of them. They take no value axis and no
   * series colour: each span wears its category's lane colour.
   */
  readonly lanes: readonly SpanSeries.SpanSeries[]
  /** The time window the x axis spans. */
  readonly xDomain: TimeDomain.TimeDomain
  /** Told the instant the crosshair moves to, and `null` when it leaves the figure. */
  readonly onHover?: ((time: DateTime.Utc | null) => void) | undefined
}

/** Room the tooltip needs beside the crosshair: its CSS `max-width` plus its `--space-5` gap from the rule. */
const TOOLTIP_ROOM = 280 + 12

/**
 * Plots' chart: every selected series on one time axis, each against its
 * value axis — its own, colour-matched, or one it shares with series of the
 * same unit and a similar magnitude; two axes on the left, two on the right —
 * with each series' `low` / `high` band shaded behind the lines and a
 * crosshair that reads every series at the pointer's time.
 *
 * @remarks
 * Deliberately a multi-axis overlay, the one recorded exception to the
 * dataviz guidance: the viewer exists to read one series against another it
 * is meant to move. Every series is drawn on a shared `0..1` scale through its
 * axis' domain, and each axis maps that scale back to the series' values —
 * the domains and ticks are `ValueAxis.assign`'s, not re-derived here. The
 * lines draw in selection order, so the series picked last is on top.
 *
 * Span series are drawn as thin lanes under the time axis, one per series,
 * with no value axis: a bar per span in its category's colour.
 *
 * Each value series wears the palette index `colours` gives it. The page
 * keeps that assignment (`useColourSlots`) above the view switch, so a series
 * keeps its colour across views for as long as it stays selected.
 *
 * The crosshair snaps to the nearest `Crosshair.stops` boundary — a reading,
 * a level or a span starting or ending — across all series, and lists the
 * level each value series holds there (`Series.levelAt`) and the spans each
 * lane has there (`SpanSeries.spansAt`), so the pointer never has to land on
 * a line. The whole plot is the hit area.
 *
 * A point series with more readings in the window than the frame has room for
 * dots (`bucketCountFor` at the figure's width) is drawn as buckets — a mean
 * line over a min–max envelope — and read as them: its stops are the bucket
 * middles and its row the bucket's mean. `Buckets.ofDenseSeries` decides
 * which, once per render, and the marks, the stops and the readout all take
 * that one map; a new width decides again.
 *
 * The chart, and the "Pick up to four series" line in its place while
 * nothing is selected, carry `PlotsWalkthroughAnchor.chart`.
 */
const MultiAxisChart = ({
  series,
  colours,
  lanes,
  xDomain,
  onHover,
}: MultiAxisChartProps): JSX.Element => {
  const { containerRef, container, width: figureWidth } = usePlotContainer()
  const axes = useMemo(() => ValueAxis.assign(series), [series])
  const bucketsBySeriesId = useMemo(
    () => Buckets.ofDenseSeries(series, xDomain, bucketCountFor(axes, figureWidth)),
    [series, axes, xDomain, figureWidth]
  )
  const stops = useMemo(
    () => Crosshair.stops([...series, ...lanes], xDomain, bucketsBySeriesId),
    [series, lanes, xDomain, bucketsBySeriesId]
  )
  const [hover, setHover] = useState<{
    readonly stops: readonly number[]
    readonly millis: number
  } | null>(null)
  // A hover belongs to the stops it snapped to. New axes or a new window (a
  // range change, a back navigation, the chart leaving its empty state) drop it
  // rather than leave a crosshair where the pointer never was.
  const hoverIsStale = hover !== null && hover.stops !== stops
  const hoveredMillis = hover === null || hoverIsStale ? null : hover.millis
  useEffect(() => {
    if (hoverIsStale) onHover?.(null)
  }, [hoverIsStale, onHover])

  // The legend re-renders on every crosshair move; its categories do not change with it.
  const laneCategories = useMemo(() => lanes.map((lane) => SpanSeries.categoriesOf(lane)), [lanes])
  const options = useMemo(
    () => chartOptions(axes, series, lanes, xDomain, colours, bucketsBySeriesId),
    [axes, series, lanes, xDomain, colours, bucketsBySeriesId]
  )
  const figure = usePlot(container, figureWidth, options)

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const x = figure?.scale('x')
      if (figure === null || x?.invert === undefined) return
      const pointerX = event.clientX - figure.getBoundingClientRect().left
      const inverted: unknown = x.invert(pointerX)
      if (!(inverted instanceof Date)) return
      const clamped = Math.min(
        Math.max(inverted.getTime(), xDomain[0].epochMillis),
        xDomain[1].epochMillis
      )
      const snapped = Crosshair.nearestStop(stops, clamped)
      // Most moves stay on the same stop; only a new one is news to `onHover`.
      if (snapped === hoveredMillis) return
      setHover({ stops, millis: snapped })
      onHover?.(DateTime.unsafeMake(snapped))
    },
    [figure, stops, xDomain, hoveredMillis, onHover]
  )

  const handlePointerLeave = useCallback(() => {
    setHover(null)
    onHover?.(null)
  }, [onHover])

  if (series.length === 0 && lanes.length === 0) {
    return (
      <p className={styles.empty} {...walkthroughAnchor(PlotsWalkthroughAnchor.chart)}>
        Pick up to four series
      </p>
    )
  }

  const crosshairLeft: unknown =
    hoveredMillis === null ? null : figure?.scale('x')?.apply(new Date(hoveredMillis))

  return (
    <div className={styles.chart} {...walkthroughAnchor(PlotsWalkthroughAnchor.chart)}>
      <Legend axes={axes} colours={colours} lanes={lanes} laneCategories={laneCategories} />
      <div
        className={styles['plot-area']}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
      >
        <div ref={containerRef} className={styles.figure} />
        {hoveredMillis === null || typeof crosshairLeft !== 'number' ? null : (
          <>
            <div
              className={styles.crosshair}
              style={{
                left: crosshairLeft,
                top: MARGIN_TOP,
                height: crosshairHeightFor(lanes.length),
              }}
              data-testid="crosshair-rule"
              aria-hidden="true"
            />
            <CrosshairTooltip
              axes={axes}
              colours={colours}
              lanes={lanes}
              bucketsBySeriesId={bucketsBySeriesId}
              time={DateTime.unsafeMake(hoveredMillis)}
              left={crosshairLeft}
              flip={crosshairLeft + TOOLTIP_ROOM > figureWidth}
            />
          </>
        )}
      </div>
    </div>
  )
}

export type { MultiAxisChartProps }
export { MultiAxisChart }
