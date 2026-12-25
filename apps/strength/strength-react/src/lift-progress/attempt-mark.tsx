import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { JSX } from 'react'

import styles from './attempt-mark.module.css'

/**
 * One attempt's mark on a load chart: a filled dot when it met its
 * `ExerciseRequest`, a hollow ring when it failed — told apart by shape, not
 * colour.
 */
const AttemptMark = ({
  x,
  y,
  radius,
  isMet,
}: {
  readonly x: number
  readonly y: number
  readonly radius: number
  readonly isMet: boolean
}): JSX.Element => (
  <circle
    cx={x}
    cy={y}
    r={radius}
    className={cn(
      styles['attempt-mark'],
      isMet ? styles['attempt-mark--met'] : styles['attempt-mark--failed']
    )}
  />
)

export { AttemptMark }
