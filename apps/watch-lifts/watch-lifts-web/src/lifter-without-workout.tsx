import { sectionUrl } from '@wildflowerhealthio/branding-core'
import type { WorkoutDue } from '@wildflowerhealthio/watch-lifts-core-js'
import { Match } from 'effect'
import type { JSX } from 'react'

import styles from './lifter-without-workout.module.css'

/** What Strength holds for an exercise with no one active request, in plain words. */
const notRequestedOnceTextOf = ({
  name,
  activeRequestCount,
}: WorkoutDue.ExerciseNotRequestedOnce): string =>
  activeRequestCount === 0
    ? `${name} has no current weight`
    : `${name} has ${activeRequestCount} current weights`

/**
 * A chosen lifter whose record plans no workout to send: in plain words, why,
 * and where to fix it.
 */
const LifterWithoutWorkout = ({
  workoutDue,
}: {
  readonly workoutDue: Exclude<WorkoutDue.Type, { readonly _tag: 'Planned' }>
}): JSX.Element => (
  <article className={styles['lifter-without-workout']}>
    {Match.valueTags(workoutDue, {
      // oxlint-disable-next-line react/no-unstable-nested-components
      NoProgram: ({ patient }) => (
        <>
          <h2 className="text-heading-2">{patient.displayName}</h2>
          <p className="text-body-3">
            {patient.displayName} has no program on their record, so there is no workout to send.
            Start one in <a href={sectionUrl('strength')}>Strength</a>, then open this page again.
          </p>
        </>
      ),
      // oxlint-disable-next-line react/no-unstable-nested-components
      ProgramNotReadable: ({ patient }) => (
        <>
          <h2 className="text-heading-2">{patient.displayName}</h2>
          <p className="text-body-3">
            {patient.displayName} has weights on their record, but the program they belong to could
            not be read from this server, so there is no workout to send. Check their program in{' '}
            <a href={sectionUrl('strength')}>Strength</a>.
          </p>
        </>
      ),
      // oxlint-disable-next-line react/no-unstable-nested-components
      ExercisesNotRequestedOnce: ({ patient, dayLabel, exercises }) => (
        <>
          <h2 className="text-heading-2">
            {patient.displayName}: day {dayLabel}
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

export { LifterWithoutWorkout }
