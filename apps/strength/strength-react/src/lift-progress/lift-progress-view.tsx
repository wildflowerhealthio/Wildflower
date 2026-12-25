import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import {
  ExerciseConcept,
  type ExerciseRequest,
  type ExerciseSetObservation,
  type WorkoutProcedure,
} from '@wildflowerhealthio/strength-core-js'
import type { JSX } from 'react'
import { useId } from 'react'

import { LiftProgressRow } from './lift-progress-row.tsx'
import { liftProgressesOf } from './lift-progress.ts'
import styles from './lift-progress-view.module.css'

interface LiftProgressViewProps {
  /** The lifter's workouts, in any order; those still in progress are passed over. */
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  /** The sets logged in them, in any order. */
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
  /**
   * The `ExerciseRequest`s the workouts carried out — closed ones too, since
   * each attempt is placed at the load of the one it was judged against.
   */
  readonly exerciseRequests: readonly ExerciseRequest.Type[]
}

/**
 * **Progress per lift**: one row per lift the lifter's completed workouts
 * attempted (`liftProgressesOf`), in the order first attempted, each with its
 * latest load, how far it moved and a sparkline, opening to a chart and the
 * list of every attempt. Nothing when no lift has been attempted.
 */
const LiftProgressView = (props: LiftProgressViewProps): JSX.Element | null => {
  const headingId = useId()
  const liftProgresses = liftProgressesOf(props)
  if (liftProgresses.length === 0) return null
  return (
    <section className={styles['lift-progress-view']} aria-labelledby={headingId}>
      <h2 id={headingId} className={cn('text-heading-6', styles['lift-progress-view__heading'])}>
        Progress
      </h2>
      <ul className={styles['lift-progress-view__rows']}>
        {liftProgresses.map((liftProgress) => (
          <LiftProgressRow
            key={ExerciseConcept.idOf(liftProgress.exercise)}
            liftProgress={liftProgress}
          />
        ))}
      </ul>
    </section>
  )
}

export { LiftProgressView }
export type { LiftProgressViewProps }
