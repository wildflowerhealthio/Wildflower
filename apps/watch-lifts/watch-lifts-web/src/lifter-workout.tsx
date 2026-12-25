import { sectionUrl } from '@wildflowerhealthio/branding-core'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { LiftingSession, WorkoutDue } from '@wildflowerhealthio/watch-lifts-core-js'
import { Match } from 'effect'
import type { JSX } from 'react'

import styles from './lifter-workout.module.css'

/** Up to two decimals — enough for 1.25 lb micro-plates — and no trailing zeros. */
const amountFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

/** How a person reads each UCUM code a load is in. */
const DISPLAY_UNIT_OF: {
  readonly [Unit in LiftingSession.Exercise['load']['unit']]: string
} = { '[lb_av]': 'lb', kg: 'kg' }

/** A load as a person reads it, e.g. `47.5 lb`. */
const loadTextOf = ({ value, unit }: LiftingSession.Exercise['load']): string =>
  `${amountFormat.format(value)} ${DISPLAY_UNIT_OF[unit]}`

/** What Strength holds for an exercise with no one active request, in plain words. */
const notRequestedOnceTextOf = ({
  name,
  activeRequestCount,
}: WorkoutDue.ExerciseNotRequestedOnce): string =>
  activeRequestCount === 0
    ? `${name} has no current weight`
    : `${name} has ${activeRequestCount} current weights`

/** The workout a lifter's record plans: the day, and each exercise's load and sets × reps. */
const PlannedLifterWorkout = ({
  lifter,
}: {
  readonly lifter: LiftingSession.Lifter
}): JSX.Element => (
  <>
    <h2 className="text-heading-5">
      {lifter.displayName}: {lifter.dayLabel}
    </h2>
    <table className={cn(styles['lifter-workout__exercises'], 'text-body-3')}>
      <tbody>
        {lifter.exercises.map((exercise) => (
          <tr key={exercise.exerciseId}>
            <th scope="row">{exercise.name}</th>
            <td>{loadTextOf(exercise.load)}</td>
            <td>
              {exercise.sets} × {exercise.reps}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </>
)

/**
 * One chosen lifter's workout due: the workout their record plans, or, in
 * plain words, why there is none to send and where to fix it.
 */
const LifterWorkout = ({ workoutDue }: { readonly workoutDue: WorkoutDue.Type }): JSX.Element => (
  <article className={styles['lifter-workout']}>
    {Match.valueTags(workoutDue, {
      // oxlint-disable-next-line react/no-unstable-nested-components
      Planned: ({ lifter }) => <PlannedLifterWorkout lifter={lifter} />,
      // oxlint-disable-next-line react/no-unstable-nested-components
      NoProgram: ({ patient }) => (
        <>
          <h2 className="text-heading-5">{patient.displayName}</h2>
          <p className="text-body-3">
            {patient.displayName} has no program on their record, so there is no workout to send.
            Start one in <a href={sectionUrl('strength')}>Strength</a>, then open this page again.
          </p>
        </>
      ),
      // oxlint-disable-next-line react/no-unstable-nested-components
      ExercisesNotRequestedOnce: ({ patient, dayLabel, exercises }) => (
        <>
          <h2 className="text-heading-5">
            {patient.displayName}: {dayLabel}
          </h2>
          <p className="text-body-3">
            {patient.displayName}&apos;s workout can&apos;t be sent:{' '}
            {exercises.map(notRequestedOnceTextOf).join(', ')}. Start the program again in{' '}
            <a href={sectionUrl('strength')}>Strength</a> to set the weights, then open this page
            again.
          </p>
        </>
      ),
    })}
  </article>
)

export { LifterWorkout }
