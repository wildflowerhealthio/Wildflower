import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import {
  type ExerciseRequest,
  type ExerciseSetObservation,
  HeartRateObservation,
  PerformedWorkout,
  type WorkoutProcedure,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, Option, pipe } from 'effect'
import type { JSX } from 'react'
import { useId, useMemo } from 'react'

import { LatestWorkoutActions } from './latest-workout-actions.tsx'
import type { LatestWorkoutChange } from './latest-workout-change.ts'
import { PerformedWorkoutLifts } from './performed-workout-lifts.tsx'
import styles from './workout-history-view.module.css'

/** One for every workout with none, so that nothing is matched afresh on a render. */
const NO_HEART_RATES: readonly HeartRateObservation.Type[] = []

interface WorkoutHistoryViewProps {
  /** The lifter's workouts, in any order; those still in progress are passed over. */
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  /** The sets logged in them, in any order. */
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
  /** The lifters' heart rates over their sets and rests, in any order. */
  readonly heartRateObservations: readonly HeartRateObservation.Type[]
  /**
   * The `ExerciseRequest`s the workouts carried out — closed ones too, since
   * each workout was judged against the one it carried out.
   */
  readonly exerciseRequests: readonly ExerciseRequest.Type[]
  /**
   * The latest workout as one the lifter may correct or remove, or may no
   * longer, shown under it; `None` or absent where the history only reads.
   */
  readonly latestWorkoutChange?: Option.Option<LatestWorkoutChange>
}

/**
 * The **workout history**: every completed workout, newest first, each under
 * its day's label and the date it started, listing the exercises it carried
 * out with their load, the reps of each set logged, and whether they met it.
 * One whose sets are timed says how long it took, draws them on a line of
 * time and opens to how long each took and the rest before it, and to their
 * heart rate where a watch measured it.
 *
 * @remarks
 * Grouped by workout, not by calendar day: two workouts on one day are two
 * groups. What each shows is `PerformedWorkout`'s to say: an exercise with no
 * set logged reads "Skipped", and one whose `ExerciseRequest` is not among
 * `exerciseRequests` has neither load nor badge.
 *
 * With a `latestWorkoutChange`, the workout it names has "Correct" and
 * "Remove" under its exercises, or the sentence that says why it can no
 * longer be changed ({@link LatestWorkoutActions}); no other workout has
 * either.
 */
const WorkoutHistoryView = ({
  workoutProcedures,
  exerciseSetObservations,
  heartRateObservations,
  exerciseRequests,
  latestWorkoutChange = Option.none(),
}: WorkoutHistoryViewProps): JSX.Element => {
  const headingId = useId()
  // Kept between renders: the charts redraw for a new one.
  const newestFirst = useMemo(
    () =>
      Arr.reverse(
        PerformedWorkout.forEachCompleted({
          workoutProcedures,
          exerciseSetObservations,
          exerciseRequests,
        })
      ),
    [workoutProcedures, exerciseSetObservations, exerciseRequests]
  )
  const heartRateObservationsByWorkoutId = useMemo(
    () => Arr.groupBy(heartRateObservations, HeartRateObservation.procedureIdOf),
    [heartRateObservations]
  )
  return (
    <section className={styles['workout-history-view']} aria-labelledby={headingId}>
      <h2 id={headingId} className={cn('text-heading-6', styles['workout-history-view__heading'])}>
        History
      </h2>
      {newestFirst.length === 0 ? (
        <p className={cn('text-body-2', styles['workout-history-view__empty'])}>
          No workouts yet. Submit one and it will show up here.
        </p>
      ) : (
        newestFirst.map((performedWorkout) => (
          <div
            key={performedWorkout.workoutProcedure.id}
            className={styles['workout-history-view__workout']}
          >
            <PerformedWorkoutLifts
              performedWorkout={performedWorkout}
              heartRateObservations={
                heartRateObservationsByWorkoutId[performedWorkout.workoutProcedure.id] ??
                NO_HEART_RATES
              }
            />
            {pipe(
              latestWorkoutChange,
              Option.filter(
                ({ procedureId }) => procedureId === performedWorkout.workoutProcedure.id
              ),
              Option.map((latestWorkoutChangeHere) => (
                <LatestWorkoutActions key="actions" latestWorkoutChange={latestWorkoutChangeHere} />
              )),
              Option.getOrNull
            )}
          </div>
        ))
      )}
    </section>
  )
}

export { WorkoutHistoryView }
export type { LatestWorkoutChange, WorkoutHistoryViewProps }
