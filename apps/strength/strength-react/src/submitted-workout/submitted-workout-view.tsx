import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { type PlannedWorkout, WorkoutProcedure } from '@wildflowerhealthio/strength-core'
import type { JSX } from 'react'
import { useId } from 'react'

import { ExerciseRequestProgressList } from './exercise-request-progress-list.tsx'
import styles from './submitted-workout-view.module.css'

interface SubmittedWorkoutViewProps {
  /** What `PlannedWorkout.submit` returned for the workout just submitted. */
  readonly submitted: PlannedWorkout.Submitted
}

/**
 * The **submitted workout**: what submitting it did to each exercise — the
 * increment / hold / deload decision `PlannedWorkout.submit` made, the load
 * it moves from and to, and the reps entered
 * ({@link ExerciseRequestProgressList}).
 */
const SubmittedWorkoutView = ({ submitted }: SubmittedWorkoutViewProps): JSX.Element => {
  const headingId = useId()
  return (
    <section className={styles['submitted-workout-view']} aria-labelledby={headingId}>
      <h2
        id={headingId}
        className={cn('text-heading-6', styles['submitted-workout-view__heading'])}
      >
        Workout {WorkoutProcedure.dayLabelOf(submitted.workoutProcedure)} done
      </h2>
      <ExerciseRequestProgressList submitted={submitted} />
    </section>
  )
}

export { SubmittedWorkoutView }
export type { SubmittedWorkoutViewProps }
