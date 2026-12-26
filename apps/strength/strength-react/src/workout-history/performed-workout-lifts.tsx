import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import {
  type HeartRateObservation,
  PerformedWorkout,
  WorkoutHeartRate,
} from '@wildflowerhealthio/strength-core'
import { Option } from 'effect'
import { type JSX, useId, useMemo, useState } from 'react'

import { formatWorkoutLength } from '../duration-format.ts'
import { ExpandChevron } from '../expand-chevron.tsx'
import { workoutTitleOf } from '../workout-title.ts'
import { PerformedLiftRow } from './performed-lift-row.tsx'
import styles from './performed-workout-lifts.module.css'

/**
 * One workout of the history: its day and date over its lifts. When any set
 * in it is timed its heading says how long it took too, and is a button that
 * opens every lift's times; otherwise there is nothing to open, and nothing
 * says so.
 */
const PerformedWorkoutLifts = ({
  performedWorkout,
  heartRateObservations,
}: {
  readonly performedWorkout: PerformedWorkout.Type
  /** Those of any workouts. */
  readonly heartRateObservations: readonly HeartRateObservation.Type[]
}): JSX.Element => {
  const [expanded, setExpanded] = useState(false)
  const liftsId = useId()
  const setHeartRates = useMemo(
    () => WorkoutHeartRate.forEachTimedSet(performedWorkout, heartRateObservations),
    [performedWorkout, heartRateObservations]
  )
  const title = workoutTitleOf(performedWorkout.workoutProcedure)
  return (
    <>
      <h3 className={cn('text-label-3', styles['performed-workout-lifts__heading'])}>
        {PerformedWorkout.lengthIfTimed(performedWorkout).pipe(
          Option.map((length) => (
            <button
              key="toggle"
              type="button"
              className={styles['performed-workout-lifts__toggle']}
              aria-expanded={expanded}
              aria-controls={liftsId}
              onClick={() => setExpanded((wasExpanded) => !wasExpanded)}
            >
              <span>{title}</span>{' '}
              <span className={styles['performed-workout-lifts__length']}>
                {formatWorkoutLength(length)}
                <ExpandChevron expanded={expanded} />
              </span>
            </button>
          )),
          Option.getOrElse(() => title)
        )}
      </h3>
      <ul id={liftsId} className={styles['performed-workout-lifts__lifts']}>
        {performedWorkout.performedLifts.map((performedLift) => (
          <PerformedLiftRow
            key={performedLift.serviceRequestId}
            performedLift={performedLift}
            setHeartRates={setHeartRates}
            expanded={expanded}
          />
        ))}
      </ul>
    </>
  )
}

export { PerformedWorkoutLifts }
