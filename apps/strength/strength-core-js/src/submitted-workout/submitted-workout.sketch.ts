/**
 * MODEL SKETCH for #1909, not exported from the package index: signatures
 * and doc comments only, to agree the model before any behaviour is written.
 * Every operation is a `declare`, so nothing here runs.
 *
 * The concept is the **submitted workout**: a completed workout read back
 * from the record with everything submitting it wrote, which is what removing
 * it or correcting its reps has to reverse. It will live at
 * `submitted-workout/submitted-workout.ts`, exported as `SubmittedWorkout`.
 */
import type { Observation, Procedure } from '@wildflowerhealthio/fhir-r4/resources'
import { type Array as Arr, Data, type Either, type Option, type ParseResult } from 'effect'

import type * as ExerciseRequest from '../exercise-request/exercise-request.ts'
import type * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'
import type * as PlannedWorkout from '../planned-workout/planned-workout.ts'
import type * as TrainingPlanDefinition from '../training-plan-definition/training-plan-definition.ts'
import type * as WorkoutProcedure from '../workout-procedure/workout-procedure.ts'

/**
 * One exercise of a submitted workout: the `ExerciseRequest` the workout
 * carried out, the sets entered against it, and the `ExerciseRequest` the
 * workout issued in its place when its load moved.
 */
interface SubmittedWorkoutExercise {
  /** How the training plan definition runs the exercise, and the rule its load moves by. */
  readonly trainingPlanDefinitionExercise: TrainingPlanDefinition.Exercise.Type
  /**
   * The `ExerciseRequest` the workout carried out, as the record holds it
   * now: `completed` after an increment, `revoked` after a deload, still
   * `active` on a hold.
   */
  readonly exerciseRequest: ExerciseRequest.Type
  /** The attempts at `exerciseRequest` before this workout, earliest first. */
  readonly earlierAttempts: readonly ExerciseRequest.Attempt[]
  /** The sets of the exercise entered in the workout, in set order; none when it was skipped. */
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
  /**
   * The `ExerciseRequest` that `replaces` `exerciseRequest`, as the record
   * holds it now; `None` on a hold.
   */
  readonly nextExerciseRequest: Option.Option<ExerciseRequest.Type>
}

/**
 * A completed workout and everything submitting it wrote: its
 * `WorkoutProcedure`, each set, and per exercise the progression that
 * followed.
 *
 * @remarks
 * Read back from the record, never stored. Where `PlannedWorkout.Submitted`
 * is what one submission is about to write, this is what the record holds of
 * it afterwards, whoever wrote it (Strength or the watch).
 */
interface SubmittedWorkout {
  /** The training plan definition the workout performed a day of. */
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  /** The workout, `completed`. */
  readonly workoutProcedure: WorkoutProcedure.Type
  /** Each exercise of the workout's day, once, in the day's order. */
  readonly submittedWorkoutExercises: readonly SubmittedWorkoutExercise[]
}

/**
 * The lifter's latest completed workout under `trainingPlanDefinition`
 * (`WorkoutProcedure.latestCompleted`), with what submitting it wrote; `None`
 * when no workout is completed under it.
 *
 * @param record - The training plan definition; the lifter's
 *   `ExerciseRequest`s **in every status** (the workouts read, not the
 *   training record, which holds only active ones); and the lifter's
 *   workouts and sets, in any order
 *
 * @remarks
 * It reads what is there and judges nothing: whether the workout can still
 * be removed or corrected is {@link remove}'s and {@link correct}'s to say.
 */
declare const latest: (record: {
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  readonly exerciseRequests: readonly ExerciseRequest.Type[]
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
}) => Option.Option<SubmittedWorkout>

/** An exercise of a submitted workout whose `ExerciseRequest`s are no longer as the workout left them, and why. */
interface ExerciseAndChange {
  readonly exerciseId: string
  /**
   * - `request-closed-otherwise`: the request the workout carried out is
   *   closed with nothing replacing it (a change of program revoked it).
   * - `next-request-not-active`: the request the workout issued is closed
   *   (a change of program, or of the lift's weight, since).
   * - `next-request-attempted`: a workout has been logged against the
   *   request the workout issued.
   * - `several-next-requests`: more than one request `replaces` the one the
   *   workout carried out.
   */
  readonly change:
    | 'request-closed-otherwise'
    | 'next-request-not-active'
    | 'next-request-attempted'
    | 'several-next-requests'
}

/**
 * {@link remove} or {@link correct} was asked to reverse a workout whose
 * progression has been built on since, listing every exercise it is true of.
 *
 * @remarks
 * This is the "latest workout only" limit, stated as what it protects: a
 * workout can be reversed while the requests it issued have had nothing
 * logged against them and nothing else has closed them.
 */
class ExerciseChangedSinceSubmitted extends Data.TaggedError('ExerciseChangedSinceSubmitted')<{
  readonly exercises: Arr.NonEmptyReadonlyArray<ExerciseAndChange>
  /** The id of the workout's `Procedure`. */
  readonly procedureId: string
}> {}

/**
 * {@link remove} or {@link correct} was asked to reverse a workout that is
 * not the last one started under its training plan definition: another,
 * completed or still in progress, started after it.
 */
class WorkoutStartedSinceSubmitted extends Data.TaggedError('WorkoutStartedSinceSubmitted')<{
  /** The id of the workout's `Procedure`. */
  readonly procedureId: string
  /** The ids of every workout started after it. */
  readonly laterProcedureIds: Arr.NonEmptyReadonlyArray<string>
}> {}

/**
 * Everything removing a submitted workout writes. Written as one FHIR
 * `transaction`, so it lands whole or not at all.
 */
interface Removed {
  /** The workout's `Procedure`, `entered-in-error`. No longer a `WorkoutProcedure`: only live ones decode. */
  readonly withdrawnProcedure: Procedure.Type
  /** Every set of the workout, `entered-in-error` (`Observation.RETRACTED_STATUSES`). */
  readonly withdrawnObservations: readonly Observation.Type[]
  /** Each `ExerciseRequest` the workout closed, `active` again, otherwise as it was. */
  readonly reopenedExerciseRequests: readonly ExerciseRequest.Type[]
  /** Each `ExerciseRequest` the workout issued, `entered-in-error`. */
  readonly withdrawnExerciseRequests: readonly ExerciseRequest.Type[]
}

/**
 * The submitted workout taken off the record: the lifts go back to where
 * they were before it.
 *
 * @param record - The submitted workout, and the lifter's workouts under its
 *   training plan definition (to see that none started after it)
 * @returns What to write; {@link WorkoutStartedSinceSubmitted}; or
 *   {@link ExerciseChangedSinceSubmitted} naming every exercise whose
 *   requests are no longer as the workout left them
 *
 * @remarks
 * Nothing is minted and no clock is read: every resource written already has
 * its id, so writing it again writes the same thing.
 *
 * After it, `PlannedWorkout.make` over the record plans what it planned
 * before the workout was submitted: the same day, the same
 * `ExerciseRequest`s, the same attempts and so the same "failure N of M".
 */
declare const remove: (record: {
  readonly submittedWorkout: SubmittedWorkout
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
}) => Either.Either<Removed, WorkoutStartedSinceSubmitted | ExerciseChangedSinceSubmitted>

/**
 * A resource {@link correct} writes that the workout did not: the
 * `Observation` of a set past those it recorded, or the next
 * `ServiceRequest` at an exercise the workout held and the correction moves.
 * The `Procedure`, the sets it recorded and the requests it issued keep
 * their ids.
 */
type IdToMint = Exclude<PlannedWorkout.IdToMint, { readonly resourceType: 'Procedure' }>

/**
 * Everything correcting a submitted workout's reps writes. Written as one
 * FHIR `transaction`, so it lands whole or not at all.
 */
interface Corrected {
  /**
   * The workout as corrected: what `PlannedWorkout.submit` returns for the
   * corrected reps over the planned workout as it was before the workout,
   * under the ids the workout was written with and its own start and end. A
   * set whose reps changed is `corrected`, one unchanged stays as it is.
   */
  readonly submitted: PlannedWorkout.Submitted
  /** Each set the workout recorded that the correction leaves not done, `entered-in-error`. */
  readonly withdrawnObservations: readonly Observation.Type[]
  /** Each `ExerciseRequest` the workout closed that the corrected decision holds, `active` again. */
  readonly reopenedExerciseRequests: readonly ExerciseRequest.Type[]
  /** Each `ExerciseRequest` the workout issued that the corrected decision does not, `entered-in-error`. */
  readonly withdrawnExerciseRequests: readonly ExerciseRequest.Type[]
}

/**
 * The submitted workout with its reps corrected, and each decision that
 * followed made again from the corrected sets.
 *
 * @param correction - The submitted workout; the lifter's workouts under its
 *   training plan definition; the corrected reps of each set, by exercise
 *   id, as `PlannedWorkout.submit` takes them; and `mintId` for what the
 *   workout did not write (see {@link IdToMint})
 * @returns What to write; the refusals of {@link remove}; or what
 *   `PlannedWorkout.submit` refuses the corrected reps with
 *
 * @remarks
 * Defined as {@link remove} then `PlannedWorkout.submit`, folded into one
 * write with one final state per resource id, so it has no rule of its own
 * for "increment became hold" or "hold became deload". A request the workout
 * issued and the corrected decision still issues keeps its id, at the
 * corrected load, `authoredOn` the workout's end as before.
 *
 * Correcting to the reps already recorded returns every resource as the
 * record holds it.
 */
declare const correct: (correction: {
  readonly submittedWorkout: SubmittedWorkout
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  readonly setRepsByExerciseId: PlannedWorkout.SetRepsByExerciseId
  readonly mintId: (idToMint: IdToMint) => string
}) => Either.Either<
  Corrected,
  | WorkoutStartedSinceSubmitted
  | ExerciseChangedSinceSubmitted
  | PlannedWorkout.ExerciseNotInPlannedWorkout
  | ParseResult.ParseError
>

// What the neighbouring concepts gain for the two operations above, each
// beside the transition it mirrors.

/** In `exercise-request.ts`, beside `close`: a closed `ExerciseRequest` made `active` again. */
declare const reopenExerciseRequest: (exerciseRequest: ExerciseRequest.Type) => ExerciseRequest.Type

/** In `exercise-request.ts`: an `ExerciseRequest` issued by mistake, `entered-in-error`. */
declare const withdrawExerciseRequest: (
  exerciseRequest: ExerciseRequest.Type
) => ExerciseRequest.Type

/** In `workout-procedure.ts`: the workout's `Procedure`, `entered-in-error`. */
declare const withdrawWorkoutProcedure: (workoutProcedure: WorkoutProcedure.Type) => Procedure.Type

/** In `exercise-set-observation.ts`: the set's `Observation`, `entered-in-error`. */
declare const withdrawExerciseSetObservation: (
  exerciseSetObservation: ExerciseSetObservation.Type
) => Observation.Type

export {
  correct,
  ExerciseChangedSinceSubmitted,
  latest,
  remove,
  reopenExerciseRequest,
  withdrawExerciseRequest,
  withdrawExerciseSetObservation,
  withdrawWorkoutProcedure,
  WorkoutStartedSinceSubmitted,
}
export type {
  Corrected,
  ExerciseAndChange,
  IdToMint,
  Removed,
  SubmittedWorkout as Type,
  SubmittedWorkoutExercise as Exercise,
}
