import { formatCount } from '@wildflowerhealthio/kitchen-sink'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { PartialBanner } from '@wildflowerhealthio/react-tundraish'
import { ExerciseConcept, LiftProgress } from '@wildflowerhealthio/strength-core'
import type { DateTime } from 'effect'
import type { JSX } from 'react'
import { useId } from 'react'

import { LiftProgressRow } from './lift-progress-row.tsx'
import styles from './lift-progress-view.module.css'

/** The lifter's history, those workouts still in progress passed over, and the clock. */
interface LiftProgressViewProps extends LiftProgress.History {
  /** The clock, read once per render: a row's date carries its year unless it is in the current one. */
  readonly now: () => DateTime.Utc
}

/**
 * **Progress per lift**: one row per lift the lifter's completed workouts
 * attempted (`LiftProgress.forEachLift`), in the order first attempted, each with its
 * latest load, how far it moved and a sparkline, opening to a chart and the
 * list of every attempt; and above them, how many workouts are left out of a
 * lift's progress because the `ExerciseRequest` that says its load is not
 * passed. Nothing when no lift has been attempted.
 */
const LiftProgressView = ({ now, ...history }: LiftProgressViewProps): JSX.Element | null => {
  const headingId = useId()
  const liftProgresses = LiftProgress.forEachLift(history)
  const leftOutCount = LiftProgress.workoutProceduresLeftOut(history).length
  const readAt = now()
  if (liftProgresses.length === 0 && leftOutCount === 0) return null
  return (
    <section className={styles['lift-progress-view']} aria-labelledby={headingId}>
      <h2 id={headingId} className={cn('text-heading-6', styles['lift-progress-view__heading'])}>
        Progress
      </h2>
      {leftOutCount > 0 && (
        <PartialBanner>
          {formatCount(leftOutCount, 'workout')} {leftOutCount === 1 ? 'has' : 'have'} a lift whose
          weight is not known, so {leftOutCount === 1 ? 'it is' : 'they are'} left out of that
          lift’s progress.
        </PartialBanner>
      )}
      {liftProgresses.length > 0 && (
        <ul className={styles['lift-progress-view__rows']}>
          {liftProgresses.map((liftProgress) => (
            <LiftProgressRow
              key={ExerciseConcept.idOf(liftProgress.exercise)}
              now={readAt}
              liftProgress={liftProgress}
            />
          ))}
        </ul>
      )}
    </section>
  )
}

export { LiftProgressView }
export type { LiftProgressViewProps }
