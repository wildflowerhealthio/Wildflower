import { Array as Arr } from 'effect'

import * as ExerciseRequest from '../exercise-request/exercise-request.ts'
import * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'
import * as ExerciseConcept from '../exercise/exercise-concept.ts'
import * as Load from '../load/load.ts'
import * as WorkoutProcedure from '../workout-procedure/workout-procedure.ts'

/**
 * One completed workout's attempt at a lift, beside the `ExerciseRequest` it
 * was judged against — what a lift's progress is made of.
 */
interface JudgedAttempt {
  /** The `ExerciseRequest` the workout carried out for the lift: its load is the load attempted. */
  readonly exerciseRequest: ExerciseRequest.Type
  /** The workout and the sets of the lift logged in it. */
  readonly attempt: ExerciseRequest.Attempt
}

/**
 * A lift's progress, derived and never stored: the lift, and every attempt at
 * it, in the order the workouts started.
 */
interface Type {
  readonly exercise: ExerciseConcept.Type
  readonly judgedAttempts: Arr.NonEmptyReadonlyArray<JudgedAttempt>
}

/**
 * A lift's attempts in one unit, one after another: a {@link Type}'s
 * attempts split wherever the unit of their load changes.
 */
type UnitRun = Arr.NonEmptyReadonlyArray<JudgedAttempt>

/**
 * The progress of each lift the lifter's completed workouts attempted, in the
 * order the lifts were first attempted.
 *
 * @param history - The lifter's workouts, sets and `ExerciseRequest`s, in any
 *   order — closed `ExerciseRequest`s too, since each attempt is placed at the
 *   load of the one it was judged against
 *
 * @remarks
 * A lift's attempts are `ExerciseRequest.attemptsAt` across every
 * `ExerciseRequest` of it, so a workout in progress, or one with no set of the
 * lift logged, is no attempt. A set whose `ExerciseRequest` is not passed has
 * no load to place it at, so it is left out. Workouts that tie on start keep
 * `WorkoutProcedure.completedByStart`'s order, and lifts first attempted in
 * one workout the order it carried them out in.
 */
const forEachLift = (history: {
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
  readonly exerciseRequests: readonly ExerciseRequest.Type[]
}): readonly Type[] => {
  const exerciseSetObservationsByWorkoutId = Arr.groupBy(
    history.exerciseSetObservations,
    ExerciseSetObservation.procedureIdOf
  )
  const judgedAttempts = WorkoutProcedure.completedByStart(history.workoutProcedures).flatMap(
    (workoutProcedure) =>
      Arr.filterMap(WorkoutProcedure.serviceRequestIdsOf(workoutProcedure), (serviceRequestId) =>
        Arr.findFirst(history.exerciseRequests, ({ id }) => id === serviceRequestId)
      ).flatMap((exerciseRequest) =>
        ExerciseRequest.attemptsAt(exerciseRequest, {
          workoutProcedures: [workoutProcedure],
          exerciseSetObservations: exerciseSetObservationsByWorkoutId[workoutProcedure.id] ?? [],
        }).map((attempt): JudgedAttempt => ({ exerciseRequest, attempt }))
      )
  )
  return Arr.dedupe(judgedAttempts.map(exerciseIdOf)).flatMap((exerciseId) =>
    Arr.match(
      judgedAttempts.filter((judgedAttempt) => exerciseIdOf(judgedAttempt) === exerciseId),
      {
        onEmpty: () => [],
        onNonEmpty: (attemptsAtLift): readonly Type[] => [
          {
            exercise: ExerciseRequest.exerciseOf(Arr.headNonEmpty(attemptsAtLift).exerciseRequest),
            judgedAttempts: attemptsAtLift,
          },
        ],
      }
    )
  )
}

/** The id of the lift an attempt is at. */
const exerciseIdOf = (judgedAttempt: JudgedAttempt): string =>
  ExerciseConcept.idOf(ExerciseRequest.exerciseOf(judgedAttempt.exerciseRequest))

/** The load an attempt was at: its `ExerciseRequest`'s. */
const loadOf = (judgedAttempt: JudgedAttempt): Load.Type =>
  ExerciseRequest.loadOf(judgedAttempt.exerciseRequest)

/** The value of an attempt's load, in its unit. */
const loadValueOf = (judgedAttempt: JudgedAttempt): number => Load.valueOf(loadOf(judgedAttempt))

/** Whether an attempt met its `ExerciseRequest` (`ExerciseRequest.isMetBy`). */
const isMet = (judgedAttempt: JudgedAttempt): boolean =>
  ExerciseRequest.isMetBy(judgedAttempt.exerciseRequest, judgedAttempt.attempt)

/** The reps of each set of an attempt, in set order. */
const setRepsOf = (judgedAttempt: JudgedAttempt): readonly number[] =>
  judgedAttempt.attempt.exerciseSetObservations.map(ExerciseSetObservation.repsOf)

/** The workout an attempt was made in. */
const workoutProcedureOf = (judgedAttempt: JudgedAttempt): WorkoutProcedure.Type =>
  judgedAttempt.attempt.workoutProcedure

/**
 * A lift's attempts as runs of one unit, in time order: a new run starts at
 * every change of unit, so a lift logged in kg, then lb, then kg again is
 * three runs. Loads in two units never share a run, and are never converted.
 */
const unitRunsOf = (liftProgress: Type): Arr.NonEmptyArray<UnitRun> =>
  Arr.groupWith(
    liftProgress.judgedAttempts,
    (earlier, later) => Load.unitOf(loadOf(earlier)) === Load.unitOf(loadOf(later))
  )

/** The unit every load of a run is in. */
const unitOfRun = (unitRun: UnitRun): Load.Unit => Load.unitOf(loadOf(Arr.headNonEmpty(unitRun)))

/** A run's peak: the earliest attempt at its heaviest load. */
const peakOf = (unitRun: UnitRun): JudgedAttempt =>
  unitRun.reduce((peak, judgedAttempt) =>
    loadValueOf(judgedAttempt) > loadValueOf(peak) ? judgedAttempt : peak
  )

export {
  forEachLift,
  isMet,
  loadOf,
  loadValueOf,
  peakOf,
  setRepsOf,
  unitOfRun,
  unitRunsOf,
  workoutProcedureOf,
}
export type { JudgedAttempt, Type, UnitRun }
