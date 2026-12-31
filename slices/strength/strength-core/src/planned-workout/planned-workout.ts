import type { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import {
  Array as Arr,
  Data,
  type DateTime,
  Either,
  Equivalence,
  Option,
  type ParseResult,
  pipe,
  Record as EffectRecord,
} from 'effect'

import * as ExerciseRequest from '../exercise-request/exercise-request.ts'
import * as ExerciseSetObservation from '../exercise-set-observation/exercise-set-observation.ts'
import * as ExerciseConcept from '../exercise/exercise-concept.ts'
import type * as HeartRateObservation from '../heart-rate-observation/heart-rate-observation.ts'
import * as PerformedWorkout from '../performed-workout/performed-workout.ts'
import * as TrainingPlanDefinition from '../training-plan-definition/training-plan-definition.ts'
import * as WorkoutHeartRate from '../workout-heart-rate/workout-heart-rate.ts'
import * as WorkoutProcedure from '../workout-procedure/workout-procedure.ts'

/**
 * One exercise of a planned workout: its exercise (definition) on the day,
 * the lifter's active `ExerciseRequest` at it, and the attempts at that
 * `ExerciseRequest` so far.
 */
interface PlannedWorkoutExercise {
  /** How the training plan definition runs the exercise, and the rule its load moves by. */
  readonly trainingPlanDefinitionExercise: TrainingPlanDefinition.Exercise.Type
  /** The load, sets and reps to perform; see `ExerciseRequest.loadOf`, `setsOf`, `repsOf`. */
  readonly exerciseRequest: ExerciseRequest.Type
  /** The attempts at `exerciseRequest` before this workout, earliest first, as `ExerciseRequest.attemptsAt` lists them. */
  readonly attempts: readonly ExerciseRequest.Attempt[]
}

/**
 * The workout due next — what the "today" screen shows: the next day of a
 * training plan definition and, for each exercise on it, the lifter's
 * active `ExerciseRequest` at it.
 *
 * @remarks
 * Derived from the training plan definition, the active `ExerciseRequest`s
 * and the workouts and sets performed, never stored: nothing is written
 * until {@link submit}.
 */
interface PlannedWorkout {
  /** The training plan definition the workout performs a day of. */
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  /**
   * The lifter's latest completed workout of the training plan definition,
   * which the day due follows; `None` before the first.
   */
  readonly latestCompletedWorkoutProcedure: Option.Option<WorkoutProcedure.Type>
  /** The day due, as `TrainingPlanDefinition.nextDay` finds it. */
  readonly trainingPlanDefinitionDay: TrainingPlanDefinition.Day.Type
  /** Each exercise the day runs, once, in the order it first runs it. */
  readonly plannedWorkoutExercises: readonly PlannedWorkoutExercise[]
}

/** An exercise of the day due, by id, and the ids of the active `ServiceRequest`s at it. */
interface ExerciseAndServiceRequestIds {
  readonly exerciseId: string
  /** None, or several. */
  readonly serviceRequestIds: readonly string[]
}

/**
 * `PlannedWorkout.make` found exercises of the day due with no active
 * `ExerciseRequest` of the training plan definition, or several, listing
 * every one of them.
 *
 * @remarks
 * A tagged error rather than a schema refinement: it relates the training
 * plan definition to the `ServiceRequest`s, which no single value's schema
 * can see. Start a training plan definition with
 * `ExerciseRequest.makeForEachExercise`, and the one for an exercise an
 * edit added with `ExerciseRequest.make`.
 */
class ExerciseNotRequestedOnce extends Data.TaggedError('ExerciseNotRequestedOnce')<{
  /** Every exercise of the day with no active `ExerciseRequest` or several, in the day's order. */
  readonly exercises: Arr.NonEmptyReadonlyArray<ExerciseAndServiceRequestIds>
  /** The label of the day due. */
  readonly dayLabel: string
  /** The canonical url of the training plan definition. */
  readonly trainingPlanDefinitionUrl: string
}> {
  // Data.TaggedError leaves `.message` empty by default; name the exercises so
  // a logged or thrown refusal says what was wrong.
  override get message(): string {
    const described = this.exercises.map(({ exerciseId, serviceRequestIds }) =>
      serviceRequestIds.length === 0
        ? `${JSON.stringify(exerciseId)} has none`
        : `${JSON.stringify(exerciseId)} has ${serviceRequestIds.map((id) => JSON.stringify(id)).join(', ')}`
    )
    return `day ${JSON.stringify(this.dayLabel)} of the training plan definition ${this.trainingPlanDefinitionUrl} needs exactly one active ExerciseRequest per exercise: ${described.join('; ')}`
  }
}

/**
 * The workout due next under `trainingPlanDefinition`: the day after the one
 * the latest completed workout under it performed
 * (`TrainingPlanDefinition.nextDay`) and, for each exercise of that day, its
 * one active `ExerciseRequest` of the training plan definition and the
 * attempts at it.
 *
 * @param inputs - The training plan definition; the lifter's
 *   `ExerciseRequest`s (closed ones, and those of another training plan
 *   definition, are passed over); and the lifter's workouts and sets, in any
 *   order (workouts of another training plan definition are passed over)
 * @returns The planned workout; or {@link ExerciseNotRequestedOnce} listing
 *   every exercise of the day with no active `ExerciseRequest`, or several
 *
 * @remarks
 * An exercise a day runs twice is planned once.
 */
const make = (inputs: {
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  readonly exerciseRequests: readonly ExerciseRequest.Type[]
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
}): Either.Either<PlannedWorkout, ExerciseNotRequestedOnce> => {
  const { trainingPlanDefinition } = inputs
  const workoutProcedures = inputs.workoutProcedures.filter(
    (workoutProcedure) =>
      WorkoutProcedure.trainingPlanDefinitionUrlOf(workoutProcedure) === trainingPlanDefinition.url
  )
  const latestCompletedWorkoutProcedure = WorkoutProcedure.latestCompleted(workoutProcedures)
  const trainingPlanDefinitionDay = TrainingPlanDefinition.nextDay({
    trainingPlanDefinition,
    latestCompletedWorkoutProcedure,
  })
  const activeExerciseRequests = inputs.exerciseRequests.filter(
    (exerciseRequest) =>
      exerciseRequest.status === 'active' &&
      ExerciseRequest.trainingPlanDefinitionUrlOf(exerciseRequest) === trainingPlanDefinition.url
  )
  const [notRequestedOnce, plannedWorkoutExercises] = Arr.partitionMap(
    Arr.dedupeWith(
      TrainingPlanDefinition.Day.exercisesOf(trainingPlanDefinitionDay),
      (left, right) =>
        TrainingPlanDefinition.Exercise.exerciseIdOf(left) ===
        TrainingPlanDefinition.Exercise.exerciseIdOf(right)
    ),
    (trainingPlanDefinitionExercise) => {
      const exerciseId = TrainingPlanDefinition.Exercise.exerciseIdOf(
        trainingPlanDefinitionExercise
      )
      const exerciseRequests = activeExerciseRequests.filter(
        (exerciseRequest) =>
          ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)) === exerciseId
      )
      return pipe(
        Arr.head(exerciseRequests),
        Option.filter(() => exerciseRequests.length === 1),
        Option.match({
          onNone: () =>
            Either.left<ExerciseAndServiceRequestIds>({
              exerciseId,
              serviceRequestIds: exerciseRequests.map((exerciseRequest) => exerciseRequest.id),
            }),
          onSome: (exerciseRequest) =>
            Either.right<PlannedWorkoutExercise>({
              trainingPlanDefinitionExercise,
              exerciseRequest,
              attempts: ExerciseRequest.attemptsAt(exerciseRequest, {
                workoutProcedures,
                exerciseSetObservations: inputs.exerciseSetObservations,
              }),
            }),
        })
      )
    }
  )
  if (Arr.isNonEmptyReadonlyArray(notRequestedOnce))
    return Either.left(
      new ExerciseNotRequestedOnce({
        exercises: notRequestedOnce,
        dayLabel: TrainingPlanDefinition.Day.labelOf(trainingPlanDefinitionDay),
        trainingPlanDefinitionUrl: trainingPlanDefinition.url,
      })
    )
  return Either.right({
    trainingPlanDefinition,
    latestCompletedWorkoutProcedure,
    trainingPlanDefinitionDay,
    plannedWorkoutExercises,
  })
}

/**
 * How many of the latest attempts at the exercise failed in a row — the N of
 * "failure N of M" (`ExerciseRequest.consecutiveFailures`).
 */
const consecutiveFailuresOf = (plannedWorkoutExercise: PlannedWorkoutExercise): number =>
  ExerciseRequest.consecutiveFailures(
    plannedWorkoutExercise.exerciseRequest,
    plannedWorkoutExercise.attempts
  )

/**
 * How many failures in a row the exercise's rule waits for before a deload —
 * the M of "failure N of M".
 */
const failuresBeforeDeloadOf = (plannedWorkoutExercise: PlannedWorkoutExercise): number =>
  TrainingPlanDefinition.ProgressionRule.failuresBeforeDeloadOf(
    TrainingPlanDefinition.Exercise.progressionRuleOf(
      plannedWorkoutExercise.trainingPlanDefinitionExercise
    )
  )

/**
 * Where the failures in a row stand against the rule's limit before a
 * deload: `counting` while below it ("failure N of M"); `due` once at or past
 * it — as after an edit lowered it — so the next failed attempt deloads; and
 * `heldAtFloor` once at or past it with the load at the rule's floor, where a
 * failure holds (`ExerciseRequest.canDeload`).
 */
type DeloadStanding = 'counting' | 'due' | 'heldAtFloor'

/** Where the exercise's failures in a row stand against its rule's limit before a deload. */
const deloadStandingOf = (plannedWorkoutExercise: PlannedWorkoutExercise): DeloadStanding => {
  if (
    consecutiveFailuresOf(plannedWorkoutExercise) < failuresBeforeDeloadOf(plannedWorkoutExercise)
  )
    return 'counting'
  return ExerciseRequest.canDeload(
    plannedWorkoutExercise.exerciseRequest,
    TrainingPlanDefinition.Exercise.progressionRuleOf(
      plannedWorkoutExercise.trainingPlanDefinitionExercise
    )
  )
    ? 'due'
    : 'heldAtFloor'
}

/** The id of the exercise, from its exercise (definition). */
const exerciseIdOf = (plannedWorkoutExercise: PlannedWorkoutExercise): string =>
  TrainingPlanDefinition.Exercise.exerciseIdOf(
    plannedWorkoutExercise.trainingPlanDefinitionExercise
  )

/**
 * A resource {@link submit} writes, for the app to mint its id: the workout
 * `Procedure`; the `Observation` of the set at `setIndex` (from 0, in the
 * order entered) of an exercise, whose ids must sort in `setIndex` order
 * (see {@link submit}); or the next `ServiceRequest` at an exercise with sets
 * entered, used only when its load moves.
 */
type IdToMint =
  | { readonly resourceType: 'Procedure' }
  | { readonly resourceType: 'Observation'; readonly exerciseId: string; readonly setIndex: number }
  | { readonly resourceType: 'ServiceRequest'; readonly exerciseId: string }

/** One set as the lifter performed it. */
interface PerformedSet {
  /** The reps completed, clean or not; a non-negative integer. */
  readonly reps: number
  /** Whether every rep was made with clean form (`ExerciseSetObservation.isClean`). */
  readonly isClean: boolean
  /** When it started and ended, within the workout; `None` when that isn't known. */
  readonly span: Option.Option<ExerciseSetObservation.Span>
}

/** Whether two sets have the same reps, were both clean or both not, and have the same span. */
const performedSetEquivalence: Equivalence.Equivalence<PerformedSet> = Equivalence.struct({
  reps: Equivalence.number,
  isClean: Equivalence.boolean,
  span: Option.getEquivalence(ExerciseSetObservation.spanEquivalence),
})

/** Whether two exercises' sets are the same, in the same order. */
const performedSetsEquivalence: Equivalence.Equivalence<readonly PerformedSet[]> =
  Arr.getEquivalence(performedSetEquivalence)

/** The sets entered for each exercise, by exercise id, in the order performed. */
type SetsByExerciseId = EffectRecord.ReadonlyRecord<string, readonly PerformedSet[]>

/**
 * When the lifter warmed up for each exercise, before their first set of it,
 * by exercise id; an exercise they did not warm up for is absent.
 */
type WarmUpSpansByExerciseId = EffectRecord.ReadonlyRecord<string, ExerciseSetObservation.Span>

/**
 * {@link submit} was given sets or warm-ups of exercises the planned workout
 * does not run, listing every one of them — what would otherwise be dropped.
 */
class ExerciseNotInPlannedWorkout extends Data.TaggedError('ExerciseNotInPlannedWorkout')<{
  /** The ids of every exercise sets or warm-ups were entered for that the day does not run. */
  readonly exerciseIds: Arr.NonEmptyReadonlyArray<string>
  /** The label of the day planned. */
  readonly dayLabel: string
}> {
  // Data.TaggedError leaves `.message` empty by default; name the exercises so
  // a logged or thrown refusal says what was wrong.
  override get message(): string {
    return `day ${JSON.stringify(this.dayLabel)} does not run the exercises ${this.exerciseIds.map((id) => JSON.stringify(id)).join(', ')}`
  }
}

/** Everything {@link submit} writes. */
interface Submitted {
  /** The workout, `completed`. */
  readonly workoutProcedure: WorkoutProcedure.Type
  /** One per set entered, exercise by exercise in the day's order, each in the order entered. */
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
  /** The lifter's heart rate over each set, rest and warm-up it was measured in. */
  readonly heartRateObservations: readonly HeartRateObservation.Type[]
  /**
   * The progression of each exercise's `ExerciseRequest`, in the day's order:
   * write `current` and the `next` one unless the decision is a hold.
   */
  readonly exerciseRequestProgresses: readonly ExerciseRequest.Progress[]
}

/**
 * One exercise of a submitted workout: its sets made against its
 * `ExerciseRequest` in the completed `workoutProcedure`, and the
 * `ExerciseRequest` progressed over its attempts and these sets — or left as
 * a hold when no set was entered.
 *
 * @remarks
 * `ExerciseRequest.progress` runs over the attempts before this workout and
 * this one: they are the only attempts at the `ExerciseRequest`, so the rest
 * of the lifter's history cannot change the decision.
 */
const submitExercise = ({
  plannedWorkoutExercise,
  workoutProcedure,
  end,
  setsByExerciseId,
  mintId,
}: {
  readonly plannedWorkoutExercise: PlannedWorkoutExercise
  readonly workoutProcedure: WorkoutProcedure.Type
  readonly end: DateTime.Utc
  readonly setsByExerciseId: SetsByExerciseId
  readonly mintId: (idToMint: IdToMint) => string
}): Either.Either<
  {
    readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
    readonly exerciseRequestProgress: ExerciseRequest.Progress
  },
  ParseResult.ParseError
> => {
  const { exerciseRequest, trainingPlanDefinitionExercise, attempts } = plannedWorkoutExercise
  const exerciseId = exerciseIdOf(plannedWorkoutExercise)
  const performedSets = Option.getOrElse(
    EffectRecord.get(setsByExerciseId, exerciseId),
    (): readonly PerformedSet[] => []
  )
  return pipe(
    Either.all(
      performedSets.map(({ reps, isClean, span }, setIndex) =>
        ExerciseSetObservation.make({
          observationId: mintId({ resourceType: 'Observation', exerciseId, setIndex }),
          exerciseRequest,
          workoutProcedure,
          span,
          reps,
          isClean,
        })
      )
    ),
    Either.flatMap((exerciseSetObservations) =>
      Arr.isEmptyReadonlyArray(exerciseSetObservations)
        ? Either.right({
            exerciseSetObservations,
            exerciseRequestProgress: {
              decision: 'hold' as const,
              current: exerciseRequest,
              next: Option.none(),
            },
          })
        : Either.map(
            ExerciseRequest.progress({
              exerciseRequest,
              progressionRule: TrainingPlanDefinition.Exercise.progressionRuleOf(
                trainingPlanDefinitionExercise
              ),
              workoutProcedures: [
                ...attempts.map((attempt) => attempt.workoutProcedure),
                workoutProcedure,
              ],
              exerciseSetObservations: [
                ...attempts.flatMap((attempt) => attempt.exerciseSetObservations),
                ...exerciseSetObservations,
              ],
              nextServiceRequestId: mintId({ resourceType: 'ServiceRequest', exerciseId }),
              authoredOn: end,
            }),
            (exerciseRequestProgress) => ({ exerciseSetObservations, exerciseRequestProgress })
          )
    )
  )
}

/** The observations of a workout's heart rate; none when it wasn't measured. */
const heartRateObservationsOf = ({
  heartRate,
  plannedWorkoutExercises,
  warmUpSpansByExerciseId,
  performed,
}: {
  readonly heartRate: Option.Option<WorkoutHeartRate.Type>
  readonly plannedWorkoutExercises: readonly PlannedWorkoutExercise[]
  readonly warmUpSpansByExerciseId: WarmUpSpansByExerciseId
  readonly performed: Parameters<typeof PerformedWorkout.performedWorkoutOf>[0]
}): Either.Either<readonly HeartRateObservation.Type[], ParseResult.ParseError> =>
  Option.match(heartRate, {
    onNone: () => Either.right([]),
    onSome: (workoutHeartRate) =>
      WorkoutHeartRate.observationsOf({
        workoutHeartRate,
        performedWorkout: PerformedWorkout.performedWorkoutOf(performed),
        warmUpSpans: EffectRecord.fromEntries(
          Arr.filterMap(plannedWorkoutExercises, (plannedWorkoutExercise) =>
            Option.map(
              EffectRecord.get(warmUpSpansByExerciseId, exerciseIdOf(plannedWorkoutExercise)),
              (warmUpSpan) => [plannedWorkoutExercise.exerciseRequest.id, warmUpSpan] as const
            )
          )
        ),
      }),
  })

/**
 * The planned workout performed and done, as one submission: the completed
 * `WorkoutProcedure`, an `ExerciseSetObservation` per set entered, and each
 * exercise's `ExerciseRequest` progressed over its attempts and this one.
 *
 * @param submission - The planned workout; the lifter as `subject`; when the
 *   workout started and ended; each set entered, by exercise id; the lifter's
 *   `heartRate` over the workout, when it was measured, and their warm-ups,
 *   which are stored only as the heart rate over them; and `mintId`,
 *   which names the id of each resource written (see {@link IdToMint}) — return
 *   the same id for the same resource on a retry, so writing again overwrites
 *   rather than duplicates
 * @returns What to write; {@link ExerciseNotInPlannedWorkout} listing every
 *   exercise sets or warm-ups were entered for that the day does not run; or a `ParseError`
 *   when `end` is before `start`, a set's span ends before it starts, its reps
 *   are not a non-negative integer, or a load is in a unit its rule does not
 *   move. A planned workout {@link make} did not make may also be refused as
 *   `WorkoutProcedure.make` refuses one.
 *
 * @remarks
 * A set with a span has it as its `effectivePeriod`, and one without has the
 * workout's, `start` to `end`. Mint the `Observation` ids of an exercise so
 * they sort in `setIndex` order (a zero-padded index): they are all that says
 * where a set without a span was done
 * (`ExerciseSetObservation.performedIn`), so a later read would else judge the
 * sets in another order.
 *
 * An exercise with no set entered is no attempt at it: its `ExerciseRequest`
 * is left untouched, a hold with nothing written, whatever its earlier
 * attempts say. The workout still completes the day, so the next one planned
 * is the day after. Each next `ExerciseRequest` is issued at `end`.
 */
const submit = ({
  plannedWorkout,
  subject,
  start,
  end,
  setsByExerciseId,
  heartRate = Option.none(),
  warmUpSpansByExerciseId = {},
  mintId,
}: {
  readonly plannedWorkout: PlannedWorkout
  readonly subject: IdentifierAndReference.ReferenceType
  readonly start: DateTime.Utc
  readonly end: DateTime.Utc
  readonly setsByExerciseId: SetsByExerciseId
  readonly heartRate?: Option.Option<WorkoutHeartRate.Type>
  readonly warmUpSpansByExerciseId?: WarmUpSpansByExerciseId
  readonly mintId: (idToMint: IdToMint) => string
}): Either.Either<
  Submitted,
  | ExerciseNotInPlannedWorkout
  | WorkoutProcedure.DayNotInTrainingPlanDefinition
  | WorkoutProcedure.ExerciseRequestNotOfTrainingPlanDefinition
  | ParseResult.ParseError
> => {
  const { trainingPlanDefinition, trainingPlanDefinitionDay, plannedWorkoutExercises } =
    plannedWorkout
  const plannedExerciseIds = plannedWorkoutExercises.map(exerciseIdOf)
  const strayExerciseIds = Arr.dedupe([
    ...Object.keys(setsByExerciseId),
    ...Object.keys(warmUpSpansByExerciseId),
  ]).filter((exerciseId) => !plannedExerciseIds.includes(exerciseId))
  if (Arr.isNonEmptyReadonlyArray(strayExerciseIds))
    return Either.left(
      new ExerciseNotInPlannedWorkout({
        exerciseIds: strayExerciseIds,
        dayLabel: TrainingPlanDefinition.Day.labelOf(trainingPlanDefinitionDay),
      })
    )
  return pipe(
    WorkoutProcedure.make({
      procedureId: mintId({ resourceType: 'Procedure' }),
      subject,
      trainingPlanDefinition,
      trainingPlanDefinitionDay,
      exerciseRequests: plannedWorkoutExercises.map(({ exerciseRequest }) => exerciseRequest),
      start,
    }),
    Either.flatMap((startedWorkoutProcedure) =>
      WorkoutProcedure.complete(startedWorkoutProcedure, end)
    ),
    Either.flatMap((workoutProcedure) =>
      pipe(
        Either.all(
          Arr.map(plannedWorkoutExercises, (plannedWorkoutExercise) =>
            submitExercise({
              plannedWorkoutExercise,
              workoutProcedure,
              end,
              setsByExerciseId,
              mintId,
            })
          )
        ),
        Either.flatMap((submittedExercises) => {
          const exerciseSetObservations = submittedExercises.flatMap(
            (submittedExercise) => submittedExercise.exerciseSetObservations
          )
          return Either.map(
            heartRateObservationsOf({
              heartRate,
              plannedWorkoutExercises,
              warmUpSpansByExerciseId,
              performed: {
                workoutProcedure,
                workoutSets: exerciseSetObservations,
                exerciseRequests: plannedWorkoutExercises.map(
                  ({ exerciseRequest }) => exerciseRequest
                ),
              },
            }),
            (heartRateObservations): Submitted => ({
              workoutProcedure,
              exerciseSetObservations,
              heartRateObservations,
              exerciseRequestProgresses: Arr.map(
                submittedExercises,
                ({ exerciseRequestProgress }) => exerciseRequestProgress
              ),
            })
          )
        })
      )
    )
  )
}

/**
 * Every resource a submitted workout writes: the completed workout
 * `Procedure`, an `Observation` per set, one per set, rest and warm-up the
 * heart rate was measured in, and for each exercise whose load
 * moved its current `ServiceRequest`, closed, and the next one — nothing for
 * a hold, which leaves the current one as it is.
 */
const resourcesToWriteOf = (submitted: Submitted): readonly FhirResourceWithId[] => [
  submitted.workoutProcedure,
  ...submitted.exerciseSetObservations,
  ...submitted.heartRateObservations,
  ...submitted.exerciseRequestProgresses.flatMap(({ decision, current, next }) =>
    decision === 'hold' ? [] : [current, ...Option.toArray(next)]
  ),
]

export {
  consecutiveFailuresOf,
  ExerciseNotInPlannedWorkout,
  ExerciseNotRequestedOnce,
  exerciseIdOf,
  failuresBeforeDeloadOf,
  deloadStandingOf,
  make,
  performedSetEquivalence,
  performedSetsEquivalence,
  resourcesToWriteOf,
  submit,
}
export type {
  DeloadStanding,
  ExerciseAndServiceRequestIds,
  IdToMint,
  PlannedWorkout as Type,
  PlannedWorkoutExercise as Exercise,
  PerformedSet,
  SetsByExerciseId,
  Submitted,
  WarmUpSpansByExerciseId,
}
