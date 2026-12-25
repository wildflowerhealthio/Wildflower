import * as Plot from '@observablehq/plot'
import { ElapsedCurves, ValueAxis } from '@wildflowerhealthio/plots-fundamentals'
import { Duration } from 'effect'
import { type JSX, useId, useMemo } from 'react'

import { usePlot, usePlotContainer } from './use-plot.ts'
import styles from './elapsed-curves-chart.module.css'

const PANEL_HEIGHT = 150

/** About how many value ticks a panel has room for. */
const VALUE_TICK_COUNT = 4

/** The least px between two time ticks, whose labels are up to `"1:02:00"`. */
const TIME_TICK_SPACING = 44

const MARGIN_LEFT = 30
const MARGIN_RIGHT = 8

/** A reading as the figure draws it: its curve's member beside it. */
interface DrawnPoint {
  readonly member: ElapsedCurves.Member
  readonly elapsedSeconds: number
  /** `NaN` in a gap, which breaks a Plot line. */
  readonly value: number
}

/**
 * The stroke of the member at `index`: one hue, faint for the first and full
 * for the last.
 *
 * @remarks
 * Mixed evenly in OKLab between two steps of the accent ramp, so neighbours
 * differ by as much in dark mode as in light. The ramp's own steps between
 * them do not: in dark mode two are too close to tell apart.
 */
const strokeOf = (members: readonly ElapsedCurves.Member[], index: number): string =>
  `color-mix(in oklab, var(--color-accent-3) ${Math.round(100 * ElapsedCurves.orderFractionOf(members, index))}%, var(--color-accent-7))`

const drawnPointsOf = (
  { members }: ElapsedCurves.ElapsedCurves,
  { curves }: ElapsedCurves.Panel
): readonly DrawnPoint[] =>
  // By member, so the later is drawn over the earlier.
  members.flatMap((member) =>
    curves
      .filter(({ memberId }) => memberId === member.id)
      .flatMap(({ points }) =>
        points.map(({ elapsed, value }) => ({
          member,
          elapsedSeconds: Duration.toSeconds(elapsed),
          value: value ?? Number.NaN,
        }))
      )
  )

const withUnit = (value: number, unit: string | null): string =>
  unit === null ? String(value) : `${value} ${unit}`

/** A panel's options: hairline value grid, a clock below, a line per member and a tip on the nearest reading. */
const panelOptions = (
  elapsedCurves: ElapsedCurves.ElapsedCurves,
  panel: ElapsedCurves.Panel,
  width: number
): Plot.PlotOptions => {
  const { members, panels, unit } = elapsedCurves
  const valueDomain = ElapsedCurves.valueDomainOf(panels, VALUE_TICK_COUNT)
  const valueTicks = [...ValueAxis.ticksFor(valueDomain, VALUE_TICK_COUNT)]
  const longest = ElapsedCurves.longestOf(panel)
  const maxTimeTicks = Math.max(
    3,
    Math.floor((width - MARGIN_LEFT - MARGIN_RIGHT) / TIME_TICK_SPACING)
  )
  const points = drawnPointsOf(elapsedCurves, panel)
  const readings = points.filter(({ value }) => !Number.isNaN(value))
  const colours = {
    domain: members.map(({ id }) => id),
    range: members.map((_, index) => strokeOf(members, index)),
  }
  const place = {
    x: (point: DrawnPoint) => point.elapsedSeconds,
    y: (point: DrawnPoint) => point.value,
  }
  return {
    height: PANEL_HEIGHT,
    marginLeft: MARGIN_LEFT,
    marginRight: MARGIN_RIGHT,
    marginTop: 8,
    marginBottom: 22,
    ariaLabel: `${elapsedCurves.label}, ${panel.title}`,
    // A panel of one instant still has a width.
    x: { domain: [0, Math.max(1, Duration.toSeconds(longest))] },
    y: { domain: valueDomain },
    color: { type: 'ordinal', ...colours },
    marks: [
      Plot.gridY({ ticks: valueTicks, strokeOpacity: 0.12 }),
      Plot.axisY({ ticks: valueTicks, tickSize: 0, label: null }),
      Plot.axisX({
        ticks: ElapsedCurves.ticksUpTo(longest, maxTimeTicks).map(Duration.toSeconds),
        tickFormat: (seconds: number) => ElapsedCurves.formatElapsed(Duration.seconds(seconds)),
        tickSize: 3,
        label: null,
      }),
      Plot.line(points, {
        ...place,
        z: (point: DrawnPoint) => point.member.id,
        stroke: (point: DrawnPoint) => point.member.id,
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }),
      Plot.dot(
        readings,
        Plot.pointer({ ...place, r: 4, fill: (point: DrawnPoint) => point.member.id })
      ),
      Plot.tip(
        readings,
        Plot.pointer({
          ...place,
          // Centred over the reading: beside it, it runs off a phone's edge.
          anchor: 'bottom',
          title: ({ member, elapsedSeconds, value }: DrawnPoint) =>
            `${member.label}, ${ElapsedCurves.formatElapsed(Duration.seconds(elapsedSeconds))}\n${withUnit(value, unit)}`,
          fill: 'var(--color-raised)',
          stroke: 'var(--color-divider)',
        })
      ),
    ],
  }
}

const PanelFigure = ({
  elapsedCurves,
  panel,
}: {
  readonly elapsedCurves: ElapsedCurves.ElapsedCurves
  readonly panel: ElapsedCurves.Panel
}): JSX.Element => {
  const titleId = useId()
  const { containerRef, container, width } = usePlotContainer()
  const options = useMemo(
    () => panelOptions(elapsedCurves, panel, width),
    [elapsedCurves, panel, width]
  )
  usePlot(container, width, options)
  return (
    <figure className={styles['elapsed-curves-chart__panel']} aria-labelledby={titleId}>
      <figcaption id={titleId} className={styles['elapsed-curves-chart__title']}>
        {panel.title}
      </figcaption>
      <div ref={containerRef} className={styles['elapsed-curves-chart__figure']} />
    </figure>
  )
}

interface ElapsedCurvesChartProps {
  /** Memoise it: a new object redraws every panel. */
  readonly elapsedCurves: ElapsedCurves.ElapsedCurves
}

/**
 * The takes of one measurement laid over one another by elapsed time: a panel
 * for each zero, side by side where there is room, on one value scale, under a
 * key of the members.
 *
 * @remarks
 * The members are in an order, so their colour is one hue from faint to full,
 * and not a colour each: more than the four series colours fit, and a drift
 * from the first to the last can be seen. Colour alone names nobody, so a caller
 * with exact values to give puts them in a table beside it. A panel with no
 * curve is left out; with no reading at all nothing is drawn.
 */
const ElapsedCurvesChart = ({ elapsedCurves }: ElapsedCurvesChartProps): JSX.Element | null => {
  const { label, unit, members, panels } = elapsedCurves
  if (!ElapsedCurves.hasReadings(elapsedCurves)) return null
  return (
    <div
      className={styles['elapsed-curves-chart']}
      role="group"
      aria-label={unit === null ? label : `${label}, ${unit}`}
    >
      <ul className={styles['elapsed-curves-chart__key']}>
        {members.map((member, index) => (
          <li key={member.id} className={styles['elapsed-curves-chart__member']}>
            <span
              className={styles['elapsed-curves-chart__swatch']}
              style={{ backgroundColor: strokeOf(members, index) }}
              aria-hidden="true"
            />
            {member.label}
          </li>
        ))}
      </ul>
      <div className={styles['elapsed-curves-chart__panels']}>
        {panels
          .filter((panel) => panel.curves.length > 0)
          .map((panel) => (
            <PanelFigure key={panel.id} elapsedCurves={elapsedCurves} panel={panel} />
          ))}
      </div>
    </div>
  )
}

export { ElapsedCurvesChart }
export type { ElapsedCurvesChartProps }
