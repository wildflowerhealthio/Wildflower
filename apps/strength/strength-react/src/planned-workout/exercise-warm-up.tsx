import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { BarbellLift } from '@wildflowerhealthio/strength-core'
import type { JSX } from 'react'

import { formatLoad } from '../load-format.ts'
import { barLoadingLineOf } from './bar-loading-line.ts'
import styles from './exercise-warm-up.module.css'

/**
 * "Warm-up" on one exercise of a planned workout, closed until opened: its
 * warm-up sets, lightest first, each with its load, reps and weight a side.
 * They are read, never entered.
 */
const ExerciseWarmUp = ({
  exerciseName,
  warmUpSets,
}: {
  readonly exerciseName: string
  readonly warmUpSets: readonly BarbellLift.LoadedWarmUpSet[]
}): JSX.Element => (
  <details className={styles['exercise-warm-up']}>
    <summary
      className={cn('text-button-3', styles['exercise-warm-up__summary'])}
      aria-label={`${exerciseName} warm-up`}
    >
      Warm-up
    </summary>
    <ol className={cn('text-body-4', styles['exercise-warm-up__sets'])}>
      {warmUpSets.map(({ load, reps, barLoading }, setIndex) => (
        // oxlint-disable-next-line react/no-array-index-key -- sets have no id, and the first two are alike
        <li key={setIndex} className={styles['exercise-warm-up__set']}>
          <span className={styles['exercise-warm-up__load-reps']}>
            {formatLoad(load)} × {reps}
          </span>{' '}
          <span>{barLoadingLineOf(barLoading)}</span>
        </li>
      ))}
    </ol>
  </details>
)

export { ExerciseWarmUp }
