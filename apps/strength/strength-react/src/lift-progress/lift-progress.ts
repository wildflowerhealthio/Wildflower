import {
  ExerciseConcept,
  ExerciseRequest,
  ExerciseSetObservation,
  Load,
  WorkoutProcedure,
} from '@wildflowerhealthio/strength-core-js'
import { Array as Arr, Option } from 'effect'

/** One completed workout's attempt at a lift, beside the `ExerciseRequest` it was judged against. */
interface LiftAttempt {
  /** The `ExerciseRequest` the workout carried out for the lift: its load is the load attempted. */
  readonly exerciseRequest: ExerciseRequest.Type
  /** The workout and the sets of the lift logged in it. */
  readonly attempt: ExerciseRequest.Attempt
}

/** A lift's progress: every attempt at it, in the order the workouts started. */
interface LiftProgress {
  readonly exercise: ExerciseConcept.Type
  readonly liftAttempts: Arr.NonEmptyReadonlyArray<LiftAttempt>
}

/**
 * The progress of each lift the lifter's completed workouts attempted, in the
 * order the lifts were first attempted.
 *
 * @param history - The lifter's workouts, sets and `ExerciseRequest`s, in any
 *   order, as `WorkoutHistoryView` takes them
 *
 * @remarks
 * A lift's attempts are `ExerciseRequest.attemptsAt` across every
 * `ExerciseRequest` of it, so a workout in progress, or one with no set of the
 * lift logged, is no attempt. A set whose `ExerciseRequest` is not passed has
 * no load to place it at, so it is left out. Workouts that tie on start keep
 * `WorkoutProcedure.completedByStart`'s order, and lifts first attempted in
 * one workout the order it carried them out in.
 */
const liftProgressesOf = (history: {
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
  readonly exerciseRequests: readonly ExerciseRequest.Type[]
}): readonly LiftProgress[] => {
  const exerciseSetObservationsByWorkoutId = Arr.groupBy(
    history.exerciseSetObservations,
    ExerciseSetObservation.procedureIdOf
  )
  const liftAttempts = WorkoutProcedure.completedByStart(history.workoutProcedures).flatMap(
    (workoutProcedure) =>
      Arr.filterMap(WorkoutProcedure.serviceRequestIdsOf(workoutProcedure), (serviceRequestId) =>
        Arr.findFirst(history.exerciseRequests, ({ id }) => id === serviceRequestId)
      ).flatMap((exerciseRequest) =>
        ExerciseRequest.attemptsAt(exerciseRequest, {
          workoutProcedures: [workoutProcedure],
          exerciseSetObservations: exerciseSetObservationsByWorkoutId[workoutProcedure.id] ?? [],
        }).map((attempt): LiftAttempt => ({ exerciseRequest, attempt }))
      )
  )
  return Arr.dedupe(liftAttempts.map(exerciseIdOf)).flatMap((exerciseId) =>
    Arr.match(
      liftAttempts.filter((liftAttempt) => exerciseIdOf(liftAttempt) === exerciseId),
      {
        onEmpty: () => [],
        onNonEmpty: (attemptsAtLift): readonly LiftProgress[] => [
          {
            exercise: ExerciseRequest.exerciseOf(Arr.headNonEmpty(attemptsAtLift).exerciseRequest),
            liftAttempts: attemptsAtLift,
          },
        ],
      }
    )
  )
}

/** The id of the lift an attempt is at. */
const exerciseIdOf = (liftAttempt: LiftAttempt): string =>
  ExerciseConcept.idOf(ExerciseRequest.exerciseOf(liftAttempt.exerciseRequest))

/** The load an attempt was at: its `ExerciseRequest`'s. */
const loadOf = (liftAttempt: LiftAttempt): Load.Type =>
  ExerciseRequest.loadOf(liftAttempt.exerciseRequest)

/** Whether an attempt met its `ExerciseRequest` (`ExerciseRequest.isMetBy`). */
const isMet = (liftAttempt: LiftAttempt): boolean =>
  ExerciseRequest.isMetBy(liftAttempt.exerciseRequest, liftAttempt.attempt)

/** The reps of each set of an attempt, in set order. */
const setRepsOf = (liftAttempt: LiftAttempt): readonly number[] =>
  liftAttempt.attempt.exerciseSetObservations.map(ExerciseSetObservation.repsOf)

/**
 * A lift's attempts split where the unit of their load changes, each run
 * earliest first: loads in two units are never on one scale, and are never
 * converted.
 */
const unitRunsOf = (
  liftAttempts: Arr.NonEmptyReadonlyArray<LiftAttempt>
): Arr.NonEmptyArray<Arr.NonEmptyArray<LiftAttempt>> =>
  Arr.groupWith(
    liftAttempts,
    (earlier, later) => Load.unitOf(loadOf(earlier)) === Load.unitOf(loadOf(later))
  )

/** The value of an attempt's load, in its run's unit. */
const loadValueOf = (liftAttempt: LiftAttempt): number => Load.valueOf(loadOf(liftAttempt))

/**
 * The earliest attempt at a run's heaviest load, when that load is heavier
 * than both its first and its latest attempt's — the peak a chart names
 * beside them; `None` when one of those already shows it.
 */
const peakBetweenOf = (
  unitRun: Arr.NonEmptyReadonlyArray<LiftAttempt>
): Option.Option<LiftAttempt> => {
  const heaviest = unitRun.reduce((peak, liftAttempt) =>
    loadValueOf(liftAttempt) > loadValueOf(peak) ? liftAttempt : peak
  )
  return loadValueOf(heaviest) > loadValueOf(Arr.headNonEmpty(unitRun)) &&
    loadValueOf(heaviest) > loadValueOf(Arr.lastNonEmpty(unitRun))
    ? Option.some(heaviest)
    : Option.none()
}

export { isMet, liftProgressesOf, loadOf, loadValueOf, peakBetweenOf, setRepsOf, unitRunsOf }
export type { LiftAttempt, LiftProgress }
