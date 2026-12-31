import type { WithMandatoryId } from '@wildflowerhealthio/fhir-r4/data-types'
import type {
  FhirResourceWithId,
  Observation,
  Procedure,
} from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Data, DateTime, Either, Option, type ParseResult, pipe } from 'effect'

import * as ExerciseRequest from '../exercise-request/exercise-request.ts'
import * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'
import * as ExerciseConcept from '../exercise/exercise-concept.ts'
import * as HeartRateObservation from '../heart-rate-observation/heart-rate-observation.ts'
import * as Load from '../load/load.ts'
import * as PlannedWorkout from '../planned-workout/planned-workout.ts'
import * as TrainingPlanDefinition from '../training-plan-definition/training-plan-definition.ts'
import * as WorkoutProcedure from '../workout-procedure/workout-procedure.ts'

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
  /** The attempts at `exerciseRequest` in the lifter's other completed workouts, earliest first. */
  readonly earlierAttempts: readonly ExerciseRequest.Attempt[]
  /** The sets of the exercise entered in the workout, in set order; none when it was skipped. */
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
  /**
   * Every `ExerciseRequest` that `replaces` `exerciseRequest`, as the record
   * holds it now: the one the workout issued when the load moved, none on a
   * hold. More than one is a record the workout did not leave.
   */
  readonly nextExerciseRequests: readonly ExerciseRequest.Type[]
}

/**
 * A completed workout and everything submitting it wrote: its
 * `WorkoutProcedure`, each set, and per exercise the progression that
 * followed.
 *
 * @remarks
 * Read back from the record, never stored. Where `PlannedWorkout.Submitted`
 * is what one submission is about to write, this is what the record holds of
 * it afterwards, whoever wrote it.
 */
interface SubmittedWorkout {
  /** The training plan definition the workout performed a day of. */
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  /** The day of it the workout performed. */
  readonly trainingPlanDefinitionDay: TrainingPlanDefinition.Day.Type
  /** The workout, `completed`. */
  readonly workoutProcedure: WorkoutProcedure.Type
  /**
   * The lifter's latest completed workout of the training plan definition
   * but this one, which the day this one performed followed; `None` when
   * this is the only one.
   */
  readonly previousCompletedWorkoutProcedure: Option.Option<WorkoutProcedure.Type>
  /** Each `ExerciseRequest` the workout carried out, in its `basedOn` order: the day's. */
  readonly submittedWorkoutExercises: readonly SubmittedWorkoutExercise[]
  /** The lifter's heart rate over its sets and rests, where it was measured. */
  readonly heartRateObservations: readonly HeartRateObservation.Type[]
}

/** The id of the exercise, from its exercise (definition). */
const exerciseIdOf = (submittedWorkoutExercise: SubmittedWorkoutExercise): string =>
  TrainingPlanDefinition.Exercise.exerciseIdOf(
    submittedWorkoutExercise.trainingPlanDefinitionExercise
  )

/**
 * The sets the record holds of each exercise of the workout, by exercise id:
 * what {@link correct} takes to change nothing.
 */
const performedSetsByExerciseIdOf = ({
  workoutProcedure,
  submittedWorkoutExercises,
}: SubmittedWorkout): PlannedWorkout.SetsByExerciseId =>
  Object.fromEntries(
    submittedWorkoutExercises.map((submittedWorkoutExercise) => [
      exerciseIdOf(submittedWorkoutExercise),
      submittedWorkoutExercise.exerciseSetObservations.map(
        (exerciseSetObservation): PlannedWorkout.PerformedSet => ({
          reps: ExerciseSetObservation.repsOf(exerciseSetObservation),
          isClean: ExerciseSetObservation.isClean(exerciseSetObservation),
          span: ExerciseSetObservation.spanIn(workoutProcedure, exerciseSetObservation),
        })
      ),
    ])
  )

/**
 * The decision the workout made at the exercise, read off the record: a hold
 * when it issued no next `ExerciseRequest`, else an increment when the next
 * load is the heavier and a deload when it is not.
 */
const decisionOf = ({
  exerciseRequest,
  nextExerciseRequests,
}: SubmittedWorkoutExercise): ExerciseRequest.Decision =>
  pipe(
    Arr.head(nextExerciseRequests),
    Option.map((nextExerciseRequest) =>
      Load.valueOf(ExerciseRequest.loadOf(nextExerciseRequest)) >
      Load.valueOf(ExerciseRequest.loadOf(exerciseRequest))
        ? ('increment' as const)
        : ('deload' as const)
    ),
    Option.getOrElse(() => 'hold' as const)
  )

/**
 * How the latest completed workout no longer matches what it is read
 * against:
 *
 * - `day-not-in-program`: the training plan definition has no day with the
 *   workout's label (an edit relabelled or removed it).
 * - `exercise-not-in-program`: an `ExerciseRequest` it carried out is for an
 *   exercise the training plan definition no longer runs.
 * - `exercise-request-not-in-record`: an `ExerciseRequest` it carried out is
 *   not among those read.
 */
type Mismatch = 'day-not-in-program' | 'exercise-not-in-program' | 'exercise-request-not-in-record'

/**
 * {@link latest} found the latest completed workout but cannot read it back
 * whole: the workout is on the record, and no longer matches the training
 * plan definition or the `ExerciseRequest`s it is read against.
 */
class LatestWorkoutNotReadWhole extends Data.TaggedError('LatestWorkoutNotReadWhole')<{
  /** The latest completed workout, as the record holds it. */
  readonly workoutProcedure: WorkoutProcedure.Type
  readonly mismatch: Mismatch
}> {
  // Data.TaggedError leaves `.message` empty by default; name the workout so
  // a logged or thrown refusal says what was wrong.
  override get message(): string {
    return `the workout ${JSON.stringify(this.workoutProcedure.id)} cannot be read back with what submitting it wrote (${this.mismatch})`
  }
}

/**
 * The lifter's latest completed workout under `trainingPlanDefinition`
 * (`WorkoutProcedure.latestCompleted`), with what submitting it wrote.
 *
 * @param record - The training plan definition; the lifter's
 *   `ExerciseRequest`s **in every live status** (the workout history read,
 *   not the training record, which holds only active ones); and the lifter's
 *   workouts, sets and heart rates measured in them, in any order
 * @returns The submitted workout, `None` when no workout is completed under
 *   the training plan definition; or {@link LatestWorkoutNotReadWhole} when
 *   there is one and it cannot be read whole, saying how it no longer
 *   matches (the first {@link Mismatch} found: its day, then each
 *   `ExerciseRequest` in the workout's order)
 *
 * @remarks
 * It reads what is there and judges nothing: whether the workout can still
 * be removed or corrected is {@link remove}'s and {@link correct}'s to say.
 */
const latest = (record: {
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  readonly exerciseRequests: readonly ExerciseRequest.Type[]
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
  readonly heartRateObservations: readonly HeartRateObservation.Type[]
}): Either.Either<Option.Option<SubmittedWorkout>, LatestWorkoutNotReadWhole> => {
  const { trainingPlanDefinition, exerciseRequests } = record
  const workoutProcedures = record.workoutProcedures.filter(
    (workoutProcedure) =>
      WorkoutProcedure.trainingPlanDefinitionUrlOf(workoutProcedure) === trainingPlanDefinition.url
  )
  const readBack = (
    workoutProcedure: WorkoutProcedure.Type
  ): Either.Either<SubmittedWorkout, Mismatch> => {
    const otherWorkoutProcedures = workoutProcedures.filter(({ id }) => id !== workoutProcedure.id)
    const submittedWorkoutExerciseOf = (
      serviceRequestId: string
    ): Either.Either<SubmittedWorkoutExercise, Mismatch> =>
      Either.gen(function* () {
        const exerciseRequest = yield* Either.fromOption(
          Arr.findFirst(exerciseRequests, ({ id }) => id === serviceRequestId),
          (): Mismatch => 'exercise-request-not-in-record'
        )
        const trainingPlanDefinitionExercise = yield* Either.fromOption(
          TrainingPlanDefinition.exerciseOf({
            trainingPlanDefinition,
            exerciseId: ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)),
          }),
          (): Mismatch => 'exercise-not-in-program'
        )
        return {
          trainingPlanDefinitionExercise,
          exerciseRequest,
          earlierAttempts: ExerciseRequest.attemptsAt(exerciseRequest, {
            workoutProcedures: otherWorkoutProcedures,
            exerciseSetObservations: record.exerciseSetObservations,
          }),
          exerciseSetObservations: ExerciseSetObservation.performedIn(
            { workoutProcedure, serviceRequestId },
            record.exerciseSetObservations
          ),
          nextExerciseRequests: exerciseRequests.filter((candidate) =>
            ExerciseRequest.replacedServiceRequestIdsOf(candidate).includes(serviceRequestId)
          ),
        }
      })
    return Either.gen(function* () {
      const trainingPlanDefinitionDay = yield* Either.fromOption(
        Arr.findFirst(
          TrainingPlanDefinition.daysOf(trainingPlanDefinition),
          (candidateDay) =>
            TrainingPlanDefinition.Day.labelOf(candidateDay) ===
            WorkoutProcedure.dayLabelOf(workoutProcedure)
        ),
        (): Mismatch => 'day-not-in-program'
      )
      const submittedWorkoutExercises = yield* Either.all(
        WorkoutProcedure.serviceRequestIdsOf(workoutProcedure).map(submittedWorkoutExerciseOf)
      )
      return {
        trainingPlanDefinition,
        trainingPlanDefinitionDay,
        workoutProcedure,
        previousCompletedWorkoutProcedure: WorkoutProcedure.latestCompleted(otherWorkoutProcedures),
        submittedWorkoutExercises,
        heartRateObservations: record.heartRateObservations.filter(
          (heartRateObservation) =>
            HeartRateObservation.procedureIdOf(heartRateObservation) === workoutProcedure.id
        ),
      }
    })
  }
  return Option.match(WorkoutProcedure.latestCompleted(workoutProcedures), {
    onNone: () => Either.right(Option.none()),
    onSome: (workoutProcedure) =>
      Either.mapBoth(readBack(workoutProcedure), {
        onLeft: (mismatch) => new LatestWorkoutNotReadWhole({ workoutProcedure, mismatch }),
        onRight: Option.some,
      }),
  })
}

/**
 * The workout as it was planned before it was submitted: its day and, per
 * exercise, the `ExerciseRequest` it carried out, `active`, with the earlier
 * attempts at it. What `PlannedWorkout.make` plans again once the workout is
 * removed.
 */
const plannedWorkoutBefore = (submittedWorkout: SubmittedWorkout): PlannedWorkout.Type => ({
  trainingPlanDefinition: submittedWorkout.trainingPlanDefinition,
  latestCompletedWorkoutProcedure: submittedWorkout.previousCompletedWorkoutProcedure,
  trainingPlanDefinitionDay: submittedWorkout.trainingPlanDefinitionDay,
  plannedWorkoutExercises: submittedWorkout.submittedWorkoutExercises.map(
    ({ trainingPlanDefinitionExercise, exerciseRequest, earlierAttempts }) => ({
      trainingPlanDefinitionExercise,
      exerciseRequest: ExerciseRequest.reopen(exerciseRequest),
      attempts: earlierAttempts,
    })
  ),
})

/**
 * How the `ExerciseRequest`s of an exercise are no longer as the workout
 * left them:
 *
 * - `request-closed-otherwise`: the request the workout carried out is
 *   closed and the workout issued nothing in its place (a change of program,
 *   or of the lift's weight by hand, revoked it).
 * - `next-request-not-active`: the request the workout issued is closed (a
 *   change of program, or of the lift's weight, since).
 * - `next-request-attempted`: another workout carries out the request the
 *   workout issued.
 * - `several-next-requests`: beside the request the workout issued another
 *   `replaces` the one it carried out, or one does while it is still
 *   `active`.
 */
type ChangeSinceSubmitted =
  | 'request-closed-otherwise'
  | 'next-request-not-active'
  | 'next-request-attempted'
  | 'several-next-requests'

/** An exercise of a submitted workout whose `ExerciseRequest`s are no longer as the workout left them, and how. */
interface ExerciseAndChange {
  readonly exerciseId: string
  readonly change: ChangeSinceSubmitted
}

/**
 * {@link remove} or {@link correct} was asked to reverse a workout whose
 * progression has been built on since, listing every exercise it is true of.
 *
 * @remarks
 * A workout can be reversed while the requests it issued have had nothing
 * logged against them and nothing else has closed them.
 */
class ExerciseChangedSinceSubmitted extends Data.TaggedError('ExerciseChangedSinceSubmitted')<{
  readonly exercises: Arr.NonEmptyReadonlyArray<ExerciseAndChange>
  /** The id of the workout's `Procedure`. */
  readonly procedureId: string
}> {
  // Data.TaggedError leaves `.message` empty by default; name the exercises so
  // a logged or thrown refusal says what was wrong.
  override get message(): string {
    return `the workout ${JSON.stringify(this.procedureId)} cannot be removed or corrected, its exercise requests have changed since: ${this.exercises.map(({ exerciseId, change }) => `${JSON.stringify(exerciseId)} (${change})`).join(', ')}`
  }
}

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
}> {
  // Data.TaggedError leaves `.message` empty by default; name the workouts so
  // a logged or thrown refusal says what was wrong.
  override get message(): string {
    return `the workout ${JSON.stringify(this.procedureId)} cannot be removed or corrected, later workouts have started: ${this.laterProcedureIds.map((id) => JSON.stringify(id)).join(', ')}`
  }
}

/**
 * Everything removing a submitted workout writes. Written as one FHIR
 * `transaction`, so it lands whole or not at all.
 */
interface Removed {
  /** The workout's `Procedure`, `entered-in-error`. No longer a `WorkoutProcedure`: only live ones decode. */
  readonly withdrawnProcedure: WithMandatoryId<Procedure.Type>
  /** Every set of the workout and every heart rate stored of its sets and rests, `entered-in-error` (`Observation.RETRACTED_STATUSES`). */
  readonly withdrawnObservations: readonly WithMandatoryId<Observation.Type>[]
  /** Each `ExerciseRequest` the workout closed, `active` again, otherwise as it was. */
  readonly reopenedExerciseRequests: readonly ExerciseRequest.Type[]
  /** Each `ExerciseRequest` the workout issued, `entered-in-error`. */
  readonly withdrawnExerciseRequests: readonly ExerciseRequest.Type[]
}

/**
 * What the workout did to one exercise's `ExerciseRequest`, read off the
 * record: left it `active` (a hold, or no set entered), or closed it and
 * issued `nextExerciseRequest` in its place.
 */
type ProgressionAsLeft =
  | { readonly kind: 'held' }
  | { readonly kind: 'moved'; readonly nextExerciseRequest: ExerciseRequest.Type }

/**
 * Whether the workout issued `nextExerciseRequest`: `PlannedWorkout.submit`
 * issues each next `ExerciseRequest` at the workout's end, so one authored at
 * any other instant is a later change of the lift's weight by hand
 * (`ExerciseRequest.changeLoad`), which `replaces` the request it revokes
 * just as a deload does.
 */
const isIssuedBy = (
  workoutProcedure: WorkoutProcedure.Type,
  nextExerciseRequest: ExerciseRequest.Type
): boolean =>
  pipe(
    Option.all({
      authoredOn: Option.flatMap(
        Option.fromNullable(nextExerciseRequest.authoredOn),
        DateTime.make
      ),
      end: WorkoutProcedure.endOf(workoutProcedure),
    }),
    Option.exists(({ authoredOn, end }) => DateTime.Equivalence(authoredOn, end))
  )

/**
 * What the workout did to the exercise's `ExerciseRequest`, when the record
 * still holds it as the workout left it; else how it has changed since.
 *
 * @param workout - The workout, and the ids of the `ServiceRequest`s the
 *   lifter's other workouts carry out
 */
const progressionAsLeftOf = (
  {
    workoutProcedure,
    otherBasedOnServiceRequestIds,
  }: {
    readonly workoutProcedure: WorkoutProcedure.Type
    readonly otherBasedOnServiceRequestIds: ReadonlySet<string>
  },
  { exerciseRequest, nextExerciseRequests }: SubmittedWorkoutExercise
): Either.Either<ProgressionAsLeft, ChangeSinceSubmitted> => {
  const stillActive = exerciseRequest.status === 'active'
  const [issuedSince, issuedByWorkout] = Arr.partition(nextExerciseRequests, (next) =>
    isIssuedBy(workoutProcedure, next)
  )
  if (!Arr.isNonEmptyReadonlyArray(issuedByWorkout)) {
    if (!stillActive) return Either.left('request-closed-otherwise')
    return Arr.isEmptyReadonlyArray(issuedSince)
      ? Either.right({ kind: 'held' })
      : Either.left('several-next-requests')
  }
  const nextExerciseRequest = Arr.headNonEmpty(issuedByWorkout)
  if (stillActive || nextExerciseRequests.length > 1) return Either.left('several-next-requests')
  if (nextExerciseRequest.status !== 'active') return Either.left('next-request-not-active')
  if (otherBasedOnServiceRequestIds.has(nextExerciseRequest.id))
    return Either.left('next-request-attempted')
  return Either.right({ kind: 'moved', nextExerciseRequest })
}

/** An exercise of a submitted workout beside what the workout did to its `ExerciseRequest`. */
interface ExerciseAndProgressionAsLeft {
  readonly submittedWorkoutExercise: SubmittedWorkoutExercise
  readonly progressionAsLeft: ProgressionAsLeft
}

/**
 * Each exercise of the submitted workout beside what the workout did to its
 * `ExerciseRequest`, when nothing has been built on the workout since; else
 * the refusal {@link remove} and {@link correct} share.
 */
const reversibleExercisesOf = ({
  submittedWorkout,
  workoutProcedures,
}: {
  readonly submittedWorkout: SubmittedWorkout
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
}): Either.Either<
  readonly ExerciseAndProgressionAsLeft[],
  WorkoutStartedSinceSubmitted | ExerciseChangedSinceSubmitted
> => {
  const { workoutProcedure, trainingPlanDefinition } = submittedWorkout
  const otherWorkoutProcedures = workoutProcedures.filter(
    (otherWorkoutProcedure) =>
      otherWorkoutProcedure.id !== workoutProcedure.id &&
      WorkoutProcedure.trainingPlanDefinitionUrlOf(otherWorkoutProcedure) ===
        trainingPlanDefinition.url
  )
  const laterProcedureIds = otherWorkoutProcedures
    .filter((otherWorkoutProcedure) =>
      DateTime.greaterThan(
        WorkoutProcedure.startOf(otherWorkoutProcedure),
        WorkoutProcedure.startOf(workoutProcedure)
      )
    )
    .map(({ id }) => id)
  if (Arr.isNonEmptyArray(laterProcedureIds))
    return Either.left(
      new WorkoutStartedSinceSubmitted({ procedureId: workoutProcedure.id, laterProcedureIds })
    )
  const otherBasedOnServiceRequestIds = new Set(
    otherWorkoutProcedures.flatMap(WorkoutProcedure.serviceRequestIdsOf)
  )
  const [changedExercises, reversibleExercises] = Arr.partitionMap(
    submittedWorkout.submittedWorkoutExercises,
    (submittedWorkoutExercise) =>
      Either.mapBoth(
        progressionAsLeftOf(
          { workoutProcedure, otherBasedOnServiceRequestIds },
          submittedWorkoutExercise
        ),
        {
          onLeft: (change): ExerciseAndChange => ({
            exerciseId: exerciseIdOf(submittedWorkoutExercise),
            change,
          }),
          onRight: (progressionAsLeft): ExerciseAndProgressionAsLeft => ({
            submittedWorkoutExercise,
            progressionAsLeft,
          }),
        }
      )
  )
  return Arr.isNonEmptyArray(changedExercises)
    ? Either.left(
        new ExerciseChangedSinceSubmitted({
          exercises: changedExercises,
          procedureId: workoutProcedure.id,
        })
      )
    : Either.right(reversibleExercises)
}

/**
 * The submitted workout taken off the record: the lifts go back to where
 * they were before it.
 *
 * @param record - The submitted workout, and the lifter's workouts (to see
 *   that none under its training plan definition started after it)
 * @returns What to write; {@link WorkoutStartedSinceSubmitted}; or
 *   {@link ExerciseChangedSinceSubmitted} naming every exercise whose
 *   requests are no longer as the workout left them
 *
 * @remarks
 * Nothing is minted and no clock is read: every resource written already has
 * its id, so writing it again writes the same thing.
 *
 * After it, `PlannedWorkout.make` over the record plans
 * {@link plannedWorkoutBefore}: the same day, the same `ExerciseRequest`s,
 * the same attempts and so the same "failure N of M".
 */
const remove = (record: {
  readonly submittedWorkout: SubmittedWorkout
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
}): Either.Either<Removed, WorkoutStartedSinceSubmitted | ExerciseChangedSinceSubmitted> =>
  Either.map(reversibleExercisesOf(record), (reversibleExercises): Removed => {
    const movedExercises = reversibleExercises.flatMap(
      ({ submittedWorkoutExercise, progressionAsLeft }) =>
        progressionAsLeft.kind === 'moved'
          ? [
              {
                submittedWorkoutExercise,
                nextExerciseRequest: progressionAsLeft.nextExerciseRequest,
              },
            ]
          : []
    )
    return {
      withdrawnProcedure: WorkoutProcedure.withdraw(record.submittedWorkout.workoutProcedure),
      withdrawnObservations: [
        ...record.submittedWorkout.submittedWorkoutExercises
          .flatMap(({ exerciseSetObservations }) => exerciseSetObservations)
          .map(ExerciseSetObservation.withdraw),
        ...record.submittedWorkout.heartRateObservations.map(HeartRateObservation.withdraw),
      ],
      reopenedExerciseRequests: movedExercises.map(({ submittedWorkoutExercise }) =>
        ExerciseRequest.reopen(submittedWorkoutExercise.exerciseRequest)
      ),
      withdrawnExerciseRequests: movedExercises.map(({ nextExerciseRequest }) =>
        ExerciseRequest.withdraw(nextExerciseRequest)
      ),
    }
  })

/** Every resource removing the workout writes, each under the id the record holds it by. */
const removedResourcesOf = (removed: Removed): readonly FhirResourceWithId[] => [
  removed.withdrawnProcedure,
  ...removed.withdrawnObservations,
  ...removed.reopenedExerciseRequests,
  ...removed.withdrawnExerciseRequests,
]

/**
 * A resource {@link correct} writes that the workout did not: the
 * `Observation` of a set past those it recorded, or the next
 * `ServiceRequest` at an exercise the workout held and the correction moves.
 * The `Procedure`, the sets it recorded and the requests it issued keep
 * their ids.
 */
type IdToMint = Exclude<PlannedWorkout.IdToMint, { readonly resourceType: 'Procedure' }>

/**
 * Everything correcting a submitted workout's sets writes. Written as one
 * FHIR `transaction`, so it lands whole or not at all.
 */
interface Corrected {
  /**
   * The workout as corrected: what `PlannedWorkout.submit` returns for the
   * corrected sets over {@link plannedWorkoutBefore}, under the ids the
   * workout was written with and its own start and end. The workout's
   * `Procedure`, a set whose reps, period and form did not change and a next
   * `ExerciseRequest` still issued at the same load are the resources the
   * record holds; a set where any of them changed is `corrected`. Sets are
   * positional, so when some are left out those after them move up, each
   * taking its own span with it to an earlier id.
   */
  readonly submitted: PlannedWorkout.Submitted
  /** Each set the workout recorded that the correction leaves not done, `entered-in-error`. */
  readonly withdrawnObservations: readonly WithMandatoryId<Observation.Type>[]
  /** Each `ExerciseRequest` the workout closed that the corrected decision holds, `active` again. */
  readonly reopenedExerciseRequests: readonly ExerciseRequest.Type[]
  /** Each `ExerciseRequest` the workout issued that the corrected decision does not, `entered-in-error`. */
  readonly withdrawnExerciseRequests: readonly ExerciseRequest.Type[]
}

/**
 * The set as the correction leaves it: the recorded set at its place in the
 * exercise when its reps, its period and whether it was clean are as recorded, that set
 * `corrected` when they are not, and the newly made set when the workout
 * recorded none there.
 */
const correctedExerciseSetObservationOf = (
  recordedExerciseSetObservations: readonly ExerciseSetObservation.Type[],
  madeExerciseSetObservation: ExerciseSetObservation.Type
): Either.Either<ExerciseSetObservation.Type, ParseResult.ParseError> =>
  pipe(
    Arr.findFirst(
      recordedExerciseSetObservations,
      ({ id }) => id === madeExerciseSetObservation.id
    ),
    Option.match({
      onNone: () => Either.right(madeExerciseSetObservation),
      onSome: (recordedExerciseSetObservation) => {
        const reps = ExerciseSetObservation.repsOf(madeExerciseSetObservation)
        const period = ExerciseSetObservation.periodOf(madeExerciseSetObservation)
        const isClean = ExerciseSetObservation.isClean(madeExerciseSetObservation)
        const isAsRecorded =
          ExerciseSetObservation.repsOf(recordedExerciseSetObservation) === reps &&
          ExerciseSetObservation.isClean(recordedExerciseSetObservation) === isClean &&
          ExerciseSetObservation.spanEquivalence(
            ExerciseSetObservation.periodOf(recordedExerciseSetObservation),
            period
          )
        return isAsRecorded
          ? Either.right(recordedExerciseSetObservation)
          : ExerciseSetObservation.correct(recordedExerciseSetObservation, {
              reps,
              period,
              isClean,
            })
      },
    })
  )

/**
 * The corrected progression of one exercise with each resource the record
 * already holds unchanged put in place of its remade twin: the next
 * `ExerciseRequest` the workout issued, when the corrected decision issues
 * one asking for the same work.
 */
const progressKeepingRecorded = (
  progressionAsLeft: ProgressionAsLeft,
  exerciseRequestProgress: ExerciseRequest.Progress
): ExerciseRequest.Progress =>
  progressionAsLeft.kind === 'held'
    ? exerciseRequestProgress
    : {
        ...exerciseRequestProgress,
        next: Option.map(exerciseRequestProgress.next, (correctedNextExerciseRequest) =>
          ExerciseRequest.asksForTheSameWork(
            progressionAsLeft.nextExerciseRequest,
            correctedNextExerciseRequest
          )
            ? progressionAsLeft.nextExerciseRequest
            : correctedNextExerciseRequest
        ),
      }

/**
 * The submitted workout with its sets corrected, and each decision that
 * followed made again from the corrected sets.
 *
 * @param correction - The submitted workout; the lifter's workouts; the sets
 *   as corrected, by exercise id, as `PlannedWorkout.submit` takes them, each
 *   recorded one with the span the record holds of it
 *   ({@link performedSetsByExerciseIdOf}); and `mintId` for what the workout did
 *   not write (see {@link IdToMint}), which names a set past those recorded so
 *   that it sorts after them
 * @returns What to write; the refusals of {@link remove}; or what
 *   `PlannedWorkout.submit` refuses the corrected sets with
 *
 * @remarks
 * Defined as {@link remove} then `PlannedWorkout.submit` over
 * {@link plannedWorkoutBefore}, folded into one write with one final state
 * per resource id, so it has no rule of its own for "increment became hold"
 * or "hold became deload". A request the workout issued and the corrected
 * decision still issues keeps its id, at the corrected load, `authoredOn` the
 * workout's end as before.
 *
 * The heart rates measured in the workout stay as they are, and none is
 * written: what is corrected is the sets, and the lifter's heart rate was what
 * it was.
 *
 * Correcting to the sets already recorded returns every resource as the
 * record holds it, while `submittedWorkout.trainingPlanDefinition` still
 * runs each exercise by the rule the workout was decided under. Every
 * decision is made again by the rule as the training plan definition has it
 * now, which keeps no history of its rules: after an edit in place of a
 * rule (an increment of 5 made 10), correcting one lift also rewrites the
 * next `ExerciseRequest` of every other lift the edit touches, at the load
 * the rule now gives, though its sets and its decision are unchanged.
 */
const correct = (correction: {
  readonly submittedWorkout: SubmittedWorkout
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  readonly setsByExerciseId: PlannedWorkout.SetsByExerciseId
  readonly mintId: (idToMint: IdToMint) => string
}): Either.Either<
  Corrected,
  | WorkoutStartedSinceSubmitted
  | ExerciseChangedSinceSubmitted
  | PlannedWorkout.ExerciseNotInPlannedWorkout
  | WorkoutProcedure.DayNotInTrainingPlanDefinition
  | WorkoutProcedure.ExerciseRequestNotOfTrainingPlanDefinition
  | ParseResult.ParseError
> =>
  Either.gen(function* () {
    const { submittedWorkout, mintId } = correction
    const { workoutProcedure } = submittedWorkout
    const reversibleExercises = yield* reversibleExercisesOf(correction)
    const reversibleExerciseAt = (
      exerciseId: string
    ): Option.Option<ExerciseAndProgressionAsLeft> =>
      Arr.findFirst(
        reversibleExercises,
        ({ submittedWorkoutExercise }) => exerciseIdOf(submittedWorkoutExercise) === exerciseId
      )
    /** The id the workout wrote the resource under, when it wrote it. */
    const recordedIdOf = (idToMint: IdToMint): Option.Option<string> =>
      Option.flatMap(
        reversibleExerciseAt(idToMint.exerciseId),
        ({ submittedWorkoutExercise, progressionAsLeft }) =>
          idToMint.resourceType === 'Observation'
            ? Option.map(
                Arr.get(submittedWorkoutExercise.exerciseSetObservations, idToMint.setIndex),
                ({ id }) => id
              )
            : pipe(
                Option.some(progressionAsLeft),
                Option.filter((asLeft) => asLeft.kind === 'moved'),
                Option.map(({ nextExerciseRequest }) => nextExerciseRequest.id)
              )
      )
    const submitted = yield* PlannedWorkout.submit({
      plannedWorkout: plannedWorkoutBefore(submittedWorkout),
      subject: workoutProcedure.subject,
      start: WorkoutProcedure.startOf(workoutProcedure),
      end: Option.getOrElse(WorkoutProcedure.endOf(workoutProcedure), () =>
        WorkoutProcedure.startOf(workoutProcedure)
      ),
      setsByExerciseId: correction.setsByExerciseId,
      mintId: (idToMint) =>
        idToMint.resourceType === 'Procedure'
          ? workoutProcedure.id
          : Option.getOrElse(recordedIdOf(idToMint), () => mintId(idToMint)),
    })
    const recordedExerciseSetObservations = submittedWorkout.submittedWorkoutExercises.flatMap(
      ({ exerciseSetObservations }) => exerciseSetObservations
    )
    const exerciseSetObservations = yield* Either.all(
      submitted.exerciseSetObservations.map((madeExerciseSetObservation) =>
        correctedExerciseSetObservationOf(
          recordedExerciseSetObservations,
          madeExerciseSetObservation
        )
      )
    )
    const correctedIds = new Set(exerciseSetObservations.map(({ id }) => id))
    // `PlannedWorkout.submit` progresses each planned exercise in order, and
    // `plannedWorkoutBefore` plans them in the submitted workout's order.
    const progressions = Arr.zip(reversibleExercises, submitted.exerciseRequestProgresses)
    const heldAgain = progressions.flatMap(
      ([{ submittedWorkoutExercise, progressionAsLeft }, { decision }]) =>
        progressionAsLeft.kind === 'moved' && decision === 'hold'
          ? [
              {
                exerciseRequest: submittedWorkoutExercise.exerciseRequest,
                nextExerciseRequest: progressionAsLeft.nextExerciseRequest,
              },
            ]
          : []
    )
    return {
      submitted: {
        workoutProcedure,
        exerciseSetObservations,
        heartRateObservations: [],
        exerciseRequestProgresses: progressions.map(
          ([{ progressionAsLeft }, exerciseRequestProgress]) =>
            progressKeepingRecorded(progressionAsLeft, exerciseRequestProgress)
        ),
      },
      withdrawnObservations: recordedExerciseSetObservations
        .filter(({ id }) => !correctedIds.has(id))
        .map(ExerciseSetObservation.withdraw),
      reopenedExerciseRequests: heldAgain.map(({ exerciseRequest }) =>
        ExerciseRequest.reopen(exerciseRequest)
      ),
      withdrawnExerciseRequests: heldAgain.map(({ nextExerciseRequest }) =>
        ExerciseRequest.withdraw(nextExerciseRequest)
      ),
    }
  })

/**
 * Every resource correcting the workout writes, one per resource id: what
 * submitting it writes (`PlannedWorkout.resourcesToWriteOf`); then each set and next `ExerciseRequest` withdrawn and each `ExerciseRequest`
 * reopened.
 */
const correctedResourcesOf = (corrected: Corrected): readonly FhirResourceWithId[] => [
  ...PlannedWorkout.resourcesToWriteOf(corrected.submitted),
  ...corrected.withdrawnObservations,
  ...corrected.reopenedExerciseRequests,
  ...corrected.withdrawnExerciseRequests,
]

export {
  correct,
  correctedResourcesOf,
  decisionOf,
  ExerciseChangedSinceSubmitted,
  exerciseIdOf,
  latest,
  LatestWorkoutNotReadWhole,
  performedSetsByExerciseIdOf,
  plannedWorkoutBefore,
  remove,
  removedResourcesOf,
  WorkoutStartedSinceSubmitted,
}
export type {
  ChangeSinceSubmitted,
  Corrected,
  ExerciseAndChange,
  IdToMint,
  Mismatch,
  Removed,
  SubmittedWorkout as Type,
  SubmittedWorkoutExercise as Exercise,
}
