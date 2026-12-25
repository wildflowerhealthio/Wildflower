import { ExerciseConcept, PerformedWorkout } from '@wildflowerhealthio/strength-core'
import { Array as Arr, Option, pipe } from 'effect'
import { Fragment, type JSX } from 'react'

import { RestText, TookText } from './duration-text.tsx'
import styles from './few-sets-timed-line.module.css'

/** ", 5:10 after Overhead Press", when the rest since the lift before is known. */
const AfterPreviousLift = ({
  timing,
}: {
  readonly timing: PerformedWorkout.SetTiming
}): JSX.Element | null =>
  timing.timeBefore.pipe(
    Option.filter(PerformedWorkout.TimeBefore.$is('RestAfterLift')),
    Option.map(({ rest, previousExercise }) => (
      <span key="after">
        , <RestText rest={rest} /> after {ExerciseConcept.nameOf(previousExercise)}
      </span>
    )),
    Option.getOrNull
  )

/**
 * What an opened lift with at most one timed set says in place of a table:
 * "Took 34 s, 5:10 after Overhead Press." for its only set, "Set 3 took 31 s.
 * The others were not timed." for one of several, "Sets not timed." for none.
 * A lift with no sets says nothing.
 */
const FewSetsTimedLine = ({
  performedSets,
}: {
  readonly performedSets: readonly PerformedWorkout.PerformedSet[]
}): JSX.Element | null => {
  if (performedSets.length === 0) return null
  const isOnlySet = performedSets.length === 1
  const timedSet = pipe(
    Arr.findFirst(performedSets, PerformedWorkout.isTimed),
    Option.flatMap(({ setNumber, timing }) =>
      Option.map(timing, (setTiming) => ({ setNumber, setTiming }))
    )
  )
  return (
    <p className={styles['few-sets-timed-line']}>
      {timedSet.pipe(
        Option.map(({ setNumber, setTiming }) => (
          <Fragment key="timed">
            {isOnlySet ? 'Took' : `Set ${setNumber} took`}{' '}
            <TookText took={PerformedWorkout.tookOf(setTiming)} />
            <AfterPreviousLift timing={setTiming} />.
            {isOnlySet ? null : ' The others were not timed.'}
          </Fragment>
        )),
        Option.getOrElse(() => (isOnlySet ? 'Set not timed.' : 'Sets not timed.'))
      )}
    </p>
  )
}

export { FewSetsTimedLine }
