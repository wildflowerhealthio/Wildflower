import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr } from 'effect'
import type { JSX } from 'react'

import { AttemptMark } from './attempt-mark.tsx'
import { isMet, type LiftAttempt } from './lift-progress.ts'
import { heaviestLoadValueOf, placedAttemptsOf, polylinePointsOf } from './load-scale.ts'
import styles from './load-sparkline.module.css'

/** The sparkline's size in CSS pixels; it is drawn at that size, never stretched. */
const WIDTH = 96
const HEIGHT = 32
/** Room for a mark's radius at each edge. */
const INSET = 3

/**
 * A lift's load over a run of one unit, small enough to sit in its row: the
 * line from 0 to the heaviest load, a ring at each failed attempt and a dot at
 * the latest. Decorative — the row's text says the numbers, and its expanded
 * chart and list read every attempt.
 */
const LoadSparkline = ({
  unitRun,
  className,
}: {
  readonly unitRun: Arr.NonEmptyReadonlyArray<LiftAttempt>
  readonly className?: string
}): JSX.Element => {
  const placedAttempts = placedAttemptsOf({
    plotArea: { left: INSET, right: WIDTH - INSET, top: INSET, bottom: HEIGHT - INSET },
    loadAtTop: Math.max(heaviestLoadValueOf(unitRun), 1),
    unitRun,
  })
  const latest = Arr.lastNonEmpty(placedAttempts)
  return (
    <svg
      className={cn(styles['load-sparkline'], className)}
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
      <polyline
        className={styles['load-sparkline__line']}
        points={polylinePointsOf(placedAttempts)}
      />
      {placedAttempts
        .filter(({ liftAttempt }) => !isMet(liftAttempt) && liftAttempt !== latest.liftAttempt)
        .map(({ liftAttempt, x, y }) => (
          <AttemptMark
            key={liftAttempt.attempt.workoutProcedure.id}
            x={x}
            y={y}
            radius={2}
            isMet={false}
          />
        ))}
      <AttemptMark x={latest.x} y={latest.y} radius={2.5} isMet={isMet(latest.liftAttempt)} />
    </svg>
  )
}

export { LoadSparkline }
