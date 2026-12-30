import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ExerciseConcept, PerformedWorkout } from '@wildflowerhealthio/strength-core'
import { Option } from 'effect'
import type { JSX } from 'react'

import { RestText, TookText } from './duration-text.tsx'
import styles from './set-times-table.module.css'

/** The time before a set, as its cell says it; `isNoted` when it is the rest the closed drawing wrote. */
const TimeBeforeText = ({
  timeBefore,
  isNoted,
}: {
  readonly timeBefore: PerformedWorkout.TimeBefore
  readonly isNoted: boolean
}): JSX.Element =>
  PerformedWorkout.TimeBefore.$match(timeBefore, {
    RestInLift: ({ rest }) => (
      <span className={isNoted ? styles['set-times-table__noted-rest'] : undefined}>
        <RestText rest={rest} />
      </span>
    ),
    RestAfterLift: ({ rest, previousExercise }) => (
      <>
        <RestText rest={rest} />{' '}
        <span className={styles['set-times-table__aside']}>
          after {ExerciseConcept.nameOf(previousExercise)}
        </span>
      </>
    ),
    SinceTimedSet: ({ elapsed, setNumber }) => (
      <span className={styles['set-times-table__aside']}>
        <RestText rest={elapsed} /> since set {setNumber}
      </span>
    ),
  })

/** A lift's sets, each with its reps (those short in red, and "5 not clean"), how long it took and the rest before it. */
const SetTimesTable = ({
  performedLift,
}: {
  readonly performedLift: PerformedWorkout.PerformedLift
}): JSX.Element => {
  const notedSet = PerformedWorkout.firstShortSetWithRest(performedLift)
  return (
    <table
      className={styles['set-times-table']}
      aria-label={`${ExerciseConcept.nameOf(performedLift.exercise)} sets`}
    >
      <thead>
        <tr>
          <th scope="col">Set</th>
          <th scope="col">Reps</th>
          <th scope="col">Took</th>
          <th scope="col">Rest before</th>
        </tr>
      </thead>
      <tbody>
        {performedLift.performedSets.map((performedSet) => (
          <tr key={performedSet.setNumber}>
            <td>{performedSet.setNumber}</td>
            <td>
              <span
                className={cn(
                  performedSet.isShort ? styles['set-times-table__short-reps'] : null,
                  PerformedWorkout.isClean(performedSet)
                    ? null
                    : styles['set-times-table__not-clean-reps']
                )}
              >
                {PerformedWorkout.repsOf(performedSet)}
              </span>
              {PerformedWorkout.isClean(performedSet) ? null : (
                <>
                  {' '}
                  <span className={styles['set-times-table__aside']}>not clean</span>
                </>
              )}
            </td>
            <td>
              {performedSet.timing.pipe(
                Option.map((timing) => (
                  <TookText key="took" took={PerformedWorkout.tookOf(timing)} />
                )),
                Option.getOrElse(() => (
                  <span key="took" className={styles['set-times-table__aside']}>
                    not timed
                  </span>
                ))
              )}
            </td>
            <td>
              {performedSet.timing.pipe(
                Option.flatMap(({ timeBefore }) => timeBefore),
                Option.map((timeBefore) => (
                  <TimeBeforeText
                    key="time-before"
                    timeBefore={timeBefore}
                    isNoted={Option.contains(notedSet, performedSet)}
                  />
                )),
                Option.getOrNull
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export { SetTimesTable }
