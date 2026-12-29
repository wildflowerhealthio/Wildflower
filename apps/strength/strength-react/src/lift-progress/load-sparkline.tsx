import type { LiftProgress } from '@wildflowerhealthio/strength-core'
import type { JSX } from 'react'

import { heaviestLoadValueOf, placedAttemptsOf, polylinePointsOf } from './load-scale.ts'
import styles from './load-sparkline.module.css'

/** The sparkline's size in CSS pixels: the most it is drawn at, and smaller in the same shape where its row is short of room. */
const WIDTH = 96
const HEIGHT = 32
/** Room for the line's width at each edge. */
const INSET = 2

/**
 * A lift's load over a run of one unit, small enough to sit in its row: a
 * plain line from 0 to the heaviest load, with no marks (one attempt is a
 * dot, the line's one point). At this width a long history's attempts sit a
 * couple of pixels apart, where met and failed
 * marks would merge into blobs no legend could explain; a stall still shows
 * as a flat stretch and a deload as a drop. Decorative — the row's text says
 * the numbers, and its expanded chart and list mark and read every attempt.
 */
const LoadSparkline = ({ unitRun }: { readonly unitRun: LiftProgress.UnitRun }): JSX.Element => {
  const placedAttempts = placedAttemptsOf({
    loadScale: {
      plotArea: { left: INSET, right: WIDTH - INSET, top: INSET, bottom: HEIGHT - INSET },
      loadAtTop: Math.max(heaviestLoadValueOf(unitRun), 1),
    },
    unitRun,
  })
  return (
    <svg
      className={styles['load-sparkline']}
      width={WIDTH}
      height={HEIGHT}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      aria-hidden="true"
      focusable="false"
    >
      <line
        className={styles['load-sparkline__baseline']}
        x1={0}
        x2={WIDTH}
        y1={HEIGHT - INSET}
        y2={HEIGHT - INSET}
      />
      {placedAttempts.length === 1 ? (
        <circle
          className={styles['load-sparkline__lone-point']}
          cx={placedAttempts[0].x}
          cy={placedAttempts[0].y}
          r={2}
        />
      ) : (
        <polyline
          className={styles['load-sparkline__line']}
          points={polylinePointsOf(placedAttempts)}
        />
      )}
    </svg>
  )
}

export { LoadSparkline }
