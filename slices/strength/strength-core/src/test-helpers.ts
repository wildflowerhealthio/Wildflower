import { IdentifierAndReference } from '@wildflowerhealthio/fhir-r4/data-types'
/**
 * fast-check arbitraries and helpers that build lifting resources through
 * the `make`s, for this package's tests and, through the
 * `strength-core/test-helpers` subpath, for its consumers' tests.
 *
 * @packageDocumentation
 */
import {
  Array as Arr,
  DateTime,
  Either,
  FastCheck as fc,
  Option,
  ParseResult,
  Schema,
} from 'effect'

import * as ExerciseRequest from './exercise-request/exercise-request.ts'
import * as ExerciseSetObservation from './exercise-set-observation/exercise-set-observation.ts'
import * as ExerciseConcept from './exercise/exercise-concept.ts'
import type * as HeartRateObservation from './heart-rate-observation/heart-rate-observation.ts'
import * as Load from './load/load.ts'
import * as PlannedWorkout from './planned-workout/planned-workout.ts'
import * as StrongLifts5x5 from './plans/strong-lifts.ts'
import * as SubmittedWorkout from './submitted-workout/submitted-workout.ts'
import * as TrainingPlanDefinition from './training-plan-definition/training-plan-definition.ts'
import * as WorkoutProcedure from './workout-procedure/workout-procedure.ts'

/** The value of a make a test built from valid inputs; a refusal is a bug in the test and fails loudly. */
const made = <A, E>(result: Either.Either<A, E>): A => Either.getOrThrowWith(result, (e) => e)

/**
 * Where the issues of a refused decode or make are, as dotted paths
 * (`orderDetail.0.extension`), each once; none when it was accepted.
 */
const issuePathsOf = <A>(result: Either.Either<A, ParseResult.ParseError>): readonly string[] =>
  Either.match(result, {
    onRight: () => [],
    onLeft: (error) =>
      Arr.dedupe(
        ParseResult.ArrayFormatter.formatErrorSync(error).map((issue) => issue.path.join('.'))
      ),
  })

/** The messages of the issues of a refused decode or make; none when it was accepted. */
const issueMessagesOf = <A>(result: Either.Either<A, ParseResult.ParseError>): readonly string[] =>
  Either.match(result, {
    onRight: () => [],
    onLeft: (error) =>
      ParseResult.ArrayFormatter.formatErrorSync(error).map((issue) => issue.message),
  })

/** A resource encoded to wire JSON and decoded back, as a server round-trip leaves it. */
const throughWire = <A, I>(schema: Schema.Schema<A, I>, resource: A): A =>
  Schema.decodeUnknownSync(schema)(JSON.parse(JSON.stringify(Schema.encodeSync(schema)(resource))))

/** The lifter every generated resource is about. */
const SUBJECT: IdentifierAndReference.ReferenceType = IdentifierAndReference.referenceTo({
  resourceType: 'Patient',
  id: 'p-1',
})

/** A non-empty string with no whitespace at either end. */
const nonEmptyTrimmedStringArb: fc.Arbitrary<string> = fc
  .string({ minLength: 1 })
  .filter((text) => text.length > 0 && text.trim() === text)

/** An exercise slug, e.g. `bench-press`. */
const exerciseIdArb: fc.Arbitrary<string> = fc.stringMatching(/^[a-z]{1,8}(-[a-z]{1,8}){0,2}$/)

/** An exercise with a slug id and a non-empty, trimmed display name. */
const exerciseConceptArb: fc.Arbitrary<ExerciseConcept.Type> = fc
  .record({ id: exerciseIdArb, name: nonEmptyTrimmedStringArb })
  .map((exercise) => made(ExerciseConcept.make(exercise)))

/** Either load unit. */
const loadUnitArb: fc.Arbitrary<Load.Unit> = fc.constantFrom('[lb_av]', 'kg')

/** A finite, non-negative amount of load, fractional as well as whole. */
const amountArb: fc.Arbitrary<number> = fc.oneof(
  fc.nat({ max: 400 }).map((plates) => plates * 2.5),
  fc.double({ min: 0, max: 1000, noNaN: true })
)

/** The parameters of a progression rule within the ranges `ProgressionRule.make` accepts. */
const progressionRuleInputArb = fc.record({
  unit: loadUnitArb,
  increment: fc.oneof(fc.constantFrom(2.5, 5, 10), fc.double({ min: 0.5, max: 50, noNaN: true })),
  failuresBeforeDeload: fc.integer({ min: 1, max: 5 }),
  // At least 1%: a smaller fraction of a light load is below floating-point
  // rounding, and no real program deloads by less.
  deloadFraction: fc.oneof(
    fc.constantFrom(0.1, 0.2, 0.5),
    fc.double({ min: 0.01, max: 0.99, noNaN: true })
  ),
  minimumLoad: fc.oneof(fc.constantFrom(0, 20, 45), amountArb),
  loadStep: fc.oneof(fc.constantFrom(1, 2.5, 5), fc.double({ min: 0.5, max: 20, noNaN: true })),
})

/** A progression rule within the ranges `ProgressionRule.make` accepts. */
const progressionRuleArb: fc.Arbitrary<TrainingPlanDefinition.ProgressionRule.Type> =
  progressionRuleInputArb.map((progressionRuleParameters) =>
    made(TrainingPlanDefinition.ProgressionRule.make(progressionRuleParameters))
  )

/** An exercise (definition) running `exerciseConcept`, in range. */
const trainingPlanDefinitionExerciseForArb = (
  exerciseConcept: ExerciseConcept.Type
): fc.Arbitrary<TrainingPlanDefinition.Exercise.Type> =>
  fc
    .record({
      sets: fc.integer({ min: 1, max: 10 }),
      reps: fc.integer({ min: 1, max: 20 }),
      progressionRule: progressionRuleArb,
    })
    .map((trainingPlanDefinitionExercise) =>
      made(
        TrainingPlanDefinition.Exercise.make({ exerciseConcept, ...trainingPlanDefinitionExercise })
      )
    )

/** An exercise (definition), in range. */
const trainingPlanDefinitionExerciseArb: fc.Arbitrary<TrainingPlanDefinition.Exercise.Type> =
  exerciseConceptArb.chain(trainingPlanDefinitionExerciseForArb)

/** An instant with millisecond precision, the precision a FHIR `dateTime` keeps. */
const instantArb: fc.Arbitrary<DateTime.Utc> = fc
  .integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2100, 0, 1) })
  .map((epochMillis) => DateTime.unsafeMake(epochMillis))

/** A day label, e.g. `A` or `B2`. */
const dayLabelArb: fc.Arbitrary<string> = fc.stringMatching(/^[A-Z][0-9]?$/)

/**
 * Caps on a generated training plan definition's size. Decoding one checks
 * every exercise (definition)'s rule extension on every day, so its cost
 * grows with its size; a bigger one exercises no path a small one misses.
 */
interface TrainingPlanDefinitionSize {
  readonly maxExercises: number
  readonly maxDays: number
}

/**
 * A valid training plan definition: distinct exercises, each defined once
 * and shared by every day that runs it, and days with distinct labels.
 */
const trainingPlanDefinitionOfSizeArb = (
  size: TrainingPlanDefinitionSize
): fc.Arbitrary<TrainingPlanDefinition.Type> =>
  fc
    .uniqueArray(exerciseConceptArb, {
      minLength: 1,
      maxLength: size.maxExercises,
      selector: ExerciseConcept.idOf,
    })
    .chain((exerciseConcepts) =>
      fc.record({
        title: nonEmptyTrimmedStringArb,
        distinctTrainingPlanDefinitionExercises: fc.tuple(
          ...exerciseConcepts.map(trainingPlanDefinitionExerciseForArb)
        ),
        labels: fc.uniqueArray(dayLabelArb, { minLength: 1, maxLength: size.maxDays }),
      })
    )
    .chain(({ title, distinctTrainingPlanDefinitionExercises, labels }) =>
      fc
        .tuple(
          ...labels.map((label) =>
            fc
              .array(fc.constantFrom(...distinctTrainingPlanDefinitionExercises), {
                minLength: 1,
                maxLength: size.maxExercises,
              })
              .map((trainingPlanDefinitionExercises) =>
                made(TrainingPlanDefinition.Day.make({ label, trainingPlanDefinitionExercises }))
              )
          )
        )
        .map((trainingPlanDefinitionDays) =>
          made(
            TrainingPlanDefinition.make({
              planDefinitionId: 'plan-1',
              title,
              trainingPlanDefinitionDays,
            })
          )
        )
    )

/** A valid training plan definition of up to four exercises and three days. */
const trainingPlanDefinitionArb: fc.Arbitrary<TrainingPlanDefinition.Type> =
  trainingPlanDefinitionOfSizeArb({ maxExercises: 4, maxDays: 3 })

/**
 * A valid training plan definition of at most three exercises and two days, for the wire
 * round-trip: its cost grows with every action encoded and decoded.
 */
const smallTrainingPlanDefinitionArb: fc.Arbitrary<TrainingPlanDefinition.Type> =
  trainingPlanDefinitionOfSizeArb({ maxExercises: 3, maxDays: 2 })

/** A one-day training plan definition running `trainingPlanDefinitionExercise`. */
const trainingPlanDefinitionRunning = (
  trainingPlanDefinitionExercise: TrainingPlanDefinition.Exercise.Type
): TrainingPlanDefinition.Type =>
  made(
    TrainingPlanDefinition.make({
      planDefinitionId: 'plan-1',
      title: 'Plan',
      trainingPlanDefinitionDays: [
        made(
          TrainingPlanDefinition.Day.make({
            label: 'A',
            trainingPlanDefinitionExercises: [trainingPlanDefinitionExercise],
          })
        ),
      ],
    })
  )

/** A starting load for each exercise `trainingPlanDefinition` runs: its rule's floor, in its rule's unit. */
const startingLoadsAtFloorOf = (
  trainingPlanDefinition: TrainingPlanDefinition.Type
): ExerciseRequest.StartingLoads =>
  Object.fromEntries(
    TrainingPlanDefinition.exercisesOf(trainingPlanDefinition).map(
      (trainingPlanDefinitionExercise) => {
        const progressionRule = TrainingPlanDefinition.Exercise.progressionRuleOf(
          trainingPlanDefinitionExercise
        )
        return [
          TrainingPlanDefinition.Exercise.exerciseIdOf(trainingPlanDefinitionExercise),
          made(
            Load.make({
              value: TrainingPlanDefinition.ProgressionRule.minimumLoadOf(progressionRule),
              unit: TrainingPlanDefinition.ProgressionRule.unitOf(progressionRule),
            })
          ),
        ]
      }
    )
  )

/** When every generated `ExerciseRequest` was issued. */
const AUTHORED_ON = DateTime.unsafeMake('2026-01-05T18:00:00Z')

/**
 * The `ExerciseRequest` for `trainingPlanDefinitionExercise`, stored as
 * `sr-1`, at a load of `value` in the rule's unit.
 */
const exerciseRequestAt = (
  trainingPlanDefinitionExercise: TrainingPlanDefinition.Exercise.Type,
  value: number
): ExerciseRequest.Type =>
  made(
    ExerciseRequest.make({
      serviceRequestId: 'sr-1',
      subject: SUBJECT,
      trainingPlanDefinition: trainingPlanDefinitionRunning(trainingPlanDefinitionExercise),
      exerciseId: TrainingPlanDefinition.Exercise.exerciseIdOf(trainingPlanDefinitionExercise),
      load: made(
        Load.make({
          value,
          unit: TrainingPlanDefinition.ProgressionRule.unitOf(
            TrainingPlanDefinition.Exercise.progressionRuleOf(trainingPlanDefinitionExercise)
          ),
        })
      ),
      authoredOn: AUTHORED_ON,
    })
  )

/** An exercise (definition) and an `ExerciseRequest` made from it. */
interface TrainingPlanDefinitionExerciseAndRequest {
  readonly trainingPlanDefinitionExercise: TrainingPlanDefinition.Exercise.Type
  readonly exerciseRequest: ExerciseRequest.Type
}

/**
 * An `ExerciseRequest` for `trainingPlanDefinitionExercise`, its load at
 * least `above` over the rule's floor.
 */
const trainingPlanDefinitionExerciseAndRequestForArb = (
  trainingPlanDefinitionExercise: TrainingPlanDefinition.Exercise.Type,
  above = 0
): fc.Arbitrary<TrainingPlanDefinitionExerciseAndRequest> =>
  fc
    .oneof(
      fc.constant(above),
      amountArb.map((amount) => amount + above)
    )
    .map((extra) => ({
      trainingPlanDefinitionExercise,
      exerciseRequest: exerciseRequestAt(
        trainingPlanDefinitionExercise,
        TrainingPlanDefinition.ProgressionRule.minimumLoadOf(
          TrainingPlanDefinition.Exercise.progressionRuleOf(trainingPlanDefinitionExercise)
        ) + extra
      ),
    }))

/** An exercise (definition) and an `ExerciseRequest` in range for it. */
const trainingPlanDefinitionExerciseAndRequestArb: fc.Arbitrary<TrainingPlanDefinitionExerciseAndRequest> =
  trainingPlanDefinitionExerciseArb.chain((trainingPlanDefinitionExercise) =>
    trainingPlanDefinitionExerciseAndRequestForArb(trainingPlanDefinitionExercise)
  )

/** Any `ExerciseRequest`, in range, at either unit. */
const exerciseRequestArb: fc.Arbitrary<ExerciseRequest.Type> =
  trainingPlanDefinitionExerciseAndRequestArb.map(({ exerciseRequest }) => exerciseRequest)

/** Milliseconds one generated set takes, start to end. */
const SET_LENGTH_MS = 60_000

/** Milliseconds between the starts of consecutive sets of one workout. */
const SET_GAP_MS = 180_000

/** Milliseconds one generated workout takes, start to end: long enough for twenty sets. */
const WORKOUT_LENGTH_MS = 20 * SET_GAP_MS

/**
 * The training plan definition generated workouts perform the days of:
 * StrongLifts' `A` and `B`, stored as `plan-1`.
 */
const WORKOUT_TRAINING_PLAN_DEFINITION: TrainingPlanDefinition.Type =
  StrongLifts5x5.trainingPlanDefinition('plan-1')

/** The 18:00 UTC instant the `index`th workout of a generated history starts at, one day apart. */
const workoutStartAt = (index: number): DateTime.Utc =>
  DateTime.unsafeMake(Date.UTC(2026, 0, 1, 18) + index * 86_400_000)

/**
 * The `index`th workout of a generated history, started but not yet
 * completed, carrying out `exerciseRequest`: `A` and `B` alternating,
 * starting at {@link workoutStartAt}`(index)`.
 */
const startedWorkoutAt = ({
  exerciseRequest,
  index,
}: {
  readonly exerciseRequest: ExerciseRequest.Type
  readonly index: number
}): WorkoutProcedure.Type =>
  made(
    WorkoutProcedure.make({
      procedureId: `workout-${index}`,
      subject: SUBJECT,
      trainingPlanDefinition: WORKOUT_TRAINING_PLAN_DEFINITION,
      trainingPlanDefinitionDay:
        TrainingPlanDefinition.daysOf(WORKOUT_TRAINING_PLAN_DEFINITION)[index % 2] ??
        Arr.headNonEmpty(TrainingPlanDefinition.daysOf(WORKOUT_TRAINING_PLAN_DEFINITION)),
      exerciseRequests: [exerciseRequest],
      start: workoutStartAt(index),
    })
  )

/**
 * The `index`th completed workout of a generated history, carrying out
 * `exerciseRequest`: `A` and `B` alternating, starting at
 * {@link workoutStartAt}`(index)` and lasting {@link WORKOUT_LENGTH_MS}.
 */
const completedWorkoutAt = ({
  exerciseRequest,
  index,
}: {
  readonly exerciseRequest: ExerciseRequest.Type
  readonly index: number
}): WorkoutProcedure.Type =>
  made(
    WorkoutProcedure.complete(
      startedWorkoutAt({ exerciseRequest, index }),
      DateTime.addDuration(workoutStartAt(index), `${WORKOUT_LENGTH_MS} millis`)
    )
  )

/** A set of `reps` against `exerciseRequest` in `workoutProcedure`, starting at `start` and lasting {@link SET_LENGTH_MS}; clean unless `isClean` says not. */
const exerciseSetObservationAt = ({
  exerciseRequest,
  workoutProcedure,
  start,
  reps,
  isClean = true,
}: {
  readonly exerciseRequest: ExerciseRequest.Type
  readonly workoutProcedure: WorkoutProcedure.Type
  readonly start: DateTime.Utc
  readonly reps: number
  readonly isClean?: boolean
}): ExerciseSetObservation.Type =>
  made(
    ExerciseSetObservation.make({
      observationId: `set-${DateTime.toEpochMillis(start)}`,
      exerciseRequest,
      workoutProcedure,
      span: Option.some({ start, end: DateTime.addDuration(start, `${SET_LENGTH_MS} millis`) }),
      reps,
      isClean,
    })
  )

/**
 * A set {@link exerciseSetObservationAt} made, made again not clean: the same
 * reps against `exerciseRequest` in `workoutProcedure` from the same start, so
 * under the same id.
 */
const notCleanOf = ({
  exerciseRequest,
  workoutProcedure,
  exerciseSetObservation,
}: {
  readonly exerciseRequest: ExerciseRequest.Type
  readonly workoutProcedure: WorkoutProcedure.Type
  readonly exerciseSetObservation: ExerciseSetObservation.Type
}): ExerciseSetObservation.Type =>
  exerciseSetObservationAt({
    exerciseRequest,
    workoutProcedure,
    start: ExerciseSetObservation.startOf(exerciseSetObservation),
    reps: ExerciseSetObservation.repsOf(exerciseSetObservation),
    isClean: false,
  })

/** A completed workout and the sets logged in it. */
interface PerformedWorkout {
  readonly workoutProcedure: WorkoutProcedure.Type
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
}

/**
 * The `index`th completed workout of a generated history and its sets against
 * `exerciseRequest`: one set per entry of `reps`, {@link SET_GAP_MS} apart.
 */
const performedWorkoutAt = ({
  exerciseRequest,
  index,
  reps,
}: {
  readonly exerciseRequest: ExerciseRequest.Type
  readonly index: number
  readonly reps: readonly number[]
}): PerformedWorkout => {
  const workoutProcedure = completedWorkoutAt({ exerciseRequest, index })
  return {
    workoutProcedure,
    exerciseSetObservations: reps.map((setReps, setIndex) =>
      exerciseSetObservationAt({
        exerciseRequest,
        workoutProcedure,
        start: DateTime.addDuration(
          WorkoutProcedure.startOf(workoutProcedure),
          `${setIndex * SET_GAP_MS} millis`
        ),
        reps: setReps,
      })
    ),
  }
}

/** Reps per set that meet `exerciseRequest`, with any extra sets after. */
const successfulRepsArb = (
  exerciseRequest: ExerciseRequest.Type
): fc.Arbitrary<readonly number[]> => {
  const sets = ExerciseRequest.setsOf(exerciseRequest)
  const reps = ExerciseRequest.repsOf(exerciseRequest)
  return fc
    .tuple(
      fc.array(fc.integer({ min: reps, max: reps + 5 }), { minLength: sets, maxLength: sets }),
      fc.array(fc.nat({ max: reps + 5 }), { maxLength: 2 })
    )
    .map(([askedFor, extra]) => [...askedFor, ...extra])
}

/**
 * Reps per set that fall short of `exerciseRequest`: a set short, or a set too
 * few — but never no set at all, since a workout with no set of the exercise
 * is no attempt at it.
 */
const failedRepsArb = (exerciseRequest: ExerciseRequest.Type): fc.Arbitrary<readonly number[]> => {
  const sets = ExerciseRequest.setsOf(exerciseRequest)
  const reps = ExerciseRequest.repsOf(exerciseRequest)
  const setShort = fc
    .tuple(successfulRepsArb(exerciseRequest), fc.nat(), fc.nat({ max: reps - 1 }))
    .map(([performed, index, shortBy]) =>
      performed.map((setReps, setIndex) =>
        setIndex === index % sets ? reps - 1 - (shortBy % reps) : setReps
      )
    )
  return sets === 1
    ? setShort
    : fc.oneof(fc.array(fc.nat({ max: reps + 5 }), { minLength: 1, maxLength: sets - 1 }), setShort)
}

/** An `ExerciseRequest`, the workouts and sets performed against it, and the decision they call for. */
interface ProgressionCase {
  readonly expected: ExerciseRequest.Decision
  readonly trainingPlanDefinitionExercise: TrainingPlanDefinition.Exercise.Type
  readonly exerciseRequest: ExerciseRequest.Type
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
  /** The trailing failed workouts the history ends with. */
  readonly trailingFailures: number
}

/**
 * A history of workouts — a prior stretch succeeding or failing, then `tail`
 * — workout `i` starting at {@link workoutStartAt}`(i)`, so the tail is
 * always the most recent.
 */
const caseFrom = (spec: {
  readonly expected: ExerciseRequest.Decision
  readonly trainingPlanDefinitionExerciseAndRequest: TrainingPlanDefinitionExerciseAndRequest
  readonly tail: fc.Arbitrary<readonly (readonly number[])[]>
  readonly trailingFailures: (tailLength: number) => number
}): fc.Arbitrary<ProgressionCase> => {
  const { exerciseRequest, trainingPlanDefinitionExercise } =
    spec.trainingPlanDefinitionExerciseAndRequest
  return fc
    .tuple(
      fc.array(fc.oneof(successfulRepsArb(exerciseRequest), failedRepsArb(exerciseRequest)), {
        maxLength: 4,
      }),
      spec.tail
    )
    .map(([prior, tail]) => {
      const performed = [...prior, ...tail].map((reps, index) =>
        performedWorkoutAt({ exerciseRequest, index, reps })
      )
      return {
        expected: spec.expected,
        trainingPlanDefinitionExercise,
        exerciseRequest,
        workoutProcedures: performed.map(({ workoutProcedure }) => workoutProcedure),
        exerciseSetObservations: performed.flatMap(
          ({ exerciseSetObservations }) => exerciseSetObservations
        ),
        trailingFailures: spec.trailingFailures(tail.length),
      }
    })
}

/** The latest workout met the `ExerciseRequest`. */
const incrementCaseArb: fc.Arbitrary<ProgressionCase> =
  trainingPlanDefinitionExerciseAndRequestArb.chain((trainingPlanDefinitionExerciseAndRequest) =>
    caseFrom({
      expected: 'increment',
      trainingPlanDefinitionExerciseAndRequest,
      tail: successfulRepsArb(trainingPlanDefinitionExerciseAndRequest.exerciseRequest).map(
        (reps) => [reps]
      ),
      trailingFailures: () => 0,
    })
  )

/** Enough trailing failures at a load with room above its floor. */
const deloadCaseArb: fc.Arbitrary<ProgressionCase> = trainingPlanDefinitionExerciseArb
  .chain((trainingPlanDefinitionExercise) =>
    trainingPlanDefinitionExerciseAndRequestForArb(trainingPlanDefinitionExercise, 1)
  )
  .chain((trainingPlanDefinitionExerciseAndRequest) => {
    const failures = TrainingPlanDefinition.ProgressionRule.failuresBeforeDeloadOf(
      TrainingPlanDefinition.Exercise.progressionRuleOf(
        trainingPlanDefinitionExerciseAndRequest.trainingPlanDefinitionExercise
      )
    )
    return caseFrom({
      expected: 'deload',
      trainingPlanDefinitionExerciseAndRequest,
      tail: fc.array(failedRepsArb(trainingPlanDefinitionExerciseAndRequest.exerciseRequest), {
        minLength: failures,
        maxLength: failures + 2,
      }),
      trailingFailures: (count) => count,
    })
  })

/**
 * Too few trailing failures: a met workout, then fewer failures than a deload
 * waits for — which needs a rule that waits for at least two.
 */
const fewFailuresCaseArb: fc.Arbitrary<ProgressionCase> = fc
  .record({
    exerciseConcept: exerciseConceptArb,
    progressionRuleParameters: progressionRuleInputArb.map((progressionRuleParameters) => ({
      ...progressionRuleParameters,
      failuresBeforeDeload: Math.max(2, progressionRuleParameters.failuresBeforeDeload),
    })),
    sets: fc.integer({ min: 1, max: 10 }),
    reps: fc.integer({ min: 1, max: 20 }),
  })
  .map(({ exerciseConcept, progressionRuleParameters, sets, reps }) =>
    made(
      TrainingPlanDefinition.Exercise.make({
        exerciseConcept,
        sets,
        reps,
        progressionRule: made(
          TrainingPlanDefinition.ProgressionRule.make(progressionRuleParameters)
        ),
      })
    )
  )
  .chain((trainingPlanDefinitionExercise) =>
    trainingPlanDefinitionExerciseAndRequestForArb(trainingPlanDefinitionExercise)
  )
  .chain((trainingPlanDefinitionExerciseAndRequest) =>
    caseFrom({
      expected: 'hold',
      trainingPlanDefinitionExerciseAndRequest,
      tail: fc
        .tuple(
          successfulRepsArb(trainingPlanDefinitionExerciseAndRequest.exerciseRequest),
          fc.array(failedRepsArb(trainingPlanDefinitionExerciseAndRequest.exerciseRequest), {
            minLength: 1,
            maxLength:
              TrainingPlanDefinition.ProgressionRule.failuresBeforeDeloadOf(
                TrainingPlanDefinition.Exercise.progressionRuleOf(
                  trainingPlanDefinitionExerciseAndRequest.trainingPlanDefinitionExercise
                )
              ) - 1,
          })
        )
        .map(([met, failures]) => [met, ...failures]),
      trailingFailures: (count) => count - 1,
    })
  )

/** Enough trailing failures, but the load is already at its floor. */
const atFloorCaseArb: fc.Arbitrary<ProgressionCase> = trainingPlanDefinitionExerciseArb
  .map((trainingPlanDefinitionExercise) => ({
    trainingPlanDefinitionExercise,
    exerciseRequest: exerciseRequestAt(
      trainingPlanDefinitionExercise,
      TrainingPlanDefinition.ProgressionRule.minimumLoadOf(
        TrainingPlanDefinition.Exercise.progressionRuleOf(trainingPlanDefinitionExercise)
      )
    ),
  }))
  .chain((trainingPlanDefinitionExerciseAndRequest) => {
    const failures = TrainingPlanDefinition.ProgressionRule.failuresBeforeDeloadOf(
      TrainingPlanDefinition.Exercise.progressionRuleOf(
        trainingPlanDefinitionExerciseAndRequest.trainingPlanDefinitionExercise
      )
    )
    return caseFrom({
      expected: 'hold',
      trainingPlanDefinitionExerciseAndRequest,
      tail: fc.array(failedRepsArb(trainingPlanDefinitionExerciseAndRequest.exerciseRequest), {
        minLength: failures,
        maxLength: failures + 2,
      }),
      trailingFailures: (count) => count,
    })
  })

/** Never attempted: no sets at all. */
const unattemptedCaseArb: fc.Arbitrary<ProgressionCase> =
  trainingPlanDefinitionExerciseAndRequestArb.map(
    ({ trainingPlanDefinitionExercise, exerciseRequest }) => ({
      expected: 'hold' as const,
      trainingPlanDefinitionExercise,
      exerciseRequest,
      workoutProcedures: [],
      exerciseSetObservations: [],
      trailingFailures: 0,
    })
  )

/** A history from any of the classes. */
const progressionCaseArb: fc.Arbitrary<ProgressionCase> = fc.oneof(
  incrementCaseArb,
  deloadCaseArb,
  fewFailuresCaseArb,
  atFloorCaseArb,
  unattemptedCaseArb
)

/** The value of an `Option`, or a test failure when it holds none. */
const someOrFail = <A>(option: Option.Option<A>): A =>
  Option.getOrThrowWith(option, () => new Error('expected Some, got None'))

// A lifter's record, workout by workout

/**
 * Everything a lifter has written under one training plan definition: every
 * `ExerciseRequest` (closed ones too), workout and set — what the app would
 * have read back from the server.
 */
interface LifterRecord {
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  readonly exerciseRequests: readonly ExerciseRequest.Type[]
  readonly workoutProcedures: readonly WorkoutProcedure.Type[]
  readonly exerciseSetObservations: readonly ExerciseSetObservation.Type[]
  readonly heartRateObservations: readonly HeartRateObservation.Type[]
}

/** When the `index`th workout of a {@link LifterRecord} starts: 17:30 UTC, a day apart from Monday 21 September 2026. */
const lifterWorkoutStartAt = (index: number): DateTime.Utc =>
  DateTime.unsafeMake(Date.UTC(2026, 8, 21, 17, 30) + index * 86_400_000)

/** When the `index`th workout of a {@link LifterRecord} ends: an hour after it starts. */
const lifterWorkoutEndAt = (index: number): DateTime.Utc =>
  DateTime.addDuration(lifterWorkoutStartAt(index), '1 hour')

/** A lifter starting `trainingPlanDefinition` at `startingLoads`, each `ServiceRequest` stored as `sr-<exercise id>`. */
const startedLifterRecord = ({
  trainingPlanDefinition,
  startingLoads,
}: {
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  readonly startingLoads: ExerciseRequest.StartingLoads
}): LifterRecord => ({
  trainingPlanDefinition,
  exerciseRequests: made(
    ExerciseRequest.makeForEachExercise({
      subject: SUBJECT,
      trainingPlanDefinition,
      startingLoads,
      mintServiceRequestId: (exerciseId) => `sr-${exerciseId}`,
      authoredOn: AUTHORED_ON,
    })
  ),
  workoutProcedures: [],
  exerciseSetObservations: [],
  heartRateObservations: [],
})

/** The workout due next for the lifter. */
const plannedWorkoutOf = (lifterRecord: LifterRecord): PlannedWorkout.Type =>
  made(PlannedWorkout.make(lifterRecord))

/**
 * The workout due next submitted with `setsByExerciseId`, as the
 * `workoutProcedures.length`th workout ({@link lifterWorkoutStartAt} to
 * {@link lifterWorkoutEndAt}), every id minted from that index.
 */
const submittedSetsOf = ({
  lifterRecord,
  setsByExerciseId,
}: {
  readonly lifterRecord: LifterRecord
  readonly setsByExerciseId: PlannedWorkout.SetsByExerciseId
}): PlannedWorkout.Submitted => {
  const index = lifterRecord.workoutProcedures.length
  return made(
    PlannedWorkout.submit({
      plannedWorkout: plannedWorkoutOf(lifterRecord),
      subject: SUBJECT,
      start: lifterWorkoutStartAt(index),
      end: lifterWorkoutEndAt(index),
      setsByExerciseId,
      mintId: (idToMint) => {
        if (idToMint.resourceType === 'Procedure') return `workout-${index}`
        if (idToMint.resourceType === 'Observation')
          return `set-${index}-${idToMint.exerciseId}-${idToMint.setIndex}`
        return `sr-${index}-${idToMint.exerciseId}`
      },
    })
  )
}

/** Reps per set for each exercise, by exercise id, in the order performed. */
type SetRepsByExerciseId = Record<string, readonly number[]>

/** The sets of `setRepsByExerciseId`, each clean and with no word of when it was done. */
const cleanUntimedSetsOf = (
  setRepsByExerciseId: SetRepsByExerciseId
): PlannedWorkout.SetsByExerciseId =>
  Object.fromEntries(
    Object.entries(setRepsByExerciseId).map(([exerciseId, setReps]) => [
      exerciseId,
      setReps.map((reps) => ({ reps, isClean: true, span: Option.none() })),
    ])
  )

/** {@link submittedSetsOf} for `setRepsByExerciseId`, every set clean and none timed. */
const submittedOf = ({
  lifterRecord,
  setRepsByExerciseId,
}: {
  readonly lifterRecord: LifterRecord
  readonly setRepsByExerciseId: SetRepsByExerciseId
}): PlannedWorkout.Submitted =>
  submittedSetsOf({
    lifterRecord,
    setsByExerciseId: cleanUntimedSetsOf(setRepsByExerciseId),
  })

/**
 * The lifter's record with some of its sets timed on their own, as a watch
 * times them: `isTimed`, over and over, says which of each workout's sets, in
 * the order they were written, has a span of {@link SET_LENGTH_MS}, each two
 * minutes after the last.
 */
const withSetsTimed = (lifterRecord: LifterRecord, isTimed: readonly boolean[]): LifterRecord => ({
  ...lifterRecord,
  exerciseSetObservations: lifterRecord.workoutProcedures.flatMap((workoutProcedure) =>
    lifterRecord.exerciseSetObservations
      .filter(
        (exerciseSetObservation) =>
          ExerciseSetObservation.procedureIdOf(exerciseSetObservation) === workoutProcedure.id
      )
      .map((exerciseSetObservation, index) => {
        if (!isTimed[index % isTimed.length]) return exerciseSetObservation
        const start = DateTime.addDuration(
          WorkoutProcedure.startOf(workoutProcedure),
          `${2 * (index + 1)} minutes`
        )
        const end = DateTime.addDuration(start, `${SET_LENGTH_MS} millis`)
        return {
          ...exerciseSetObservation,
          effectivePeriod: { ...exerciseSetObservation.effectivePeriod, start, end },
        }
      })
  ),
})

/** The lifter's record once what `submitted` writes is written. */
const withSubmitted = ({
  lifterRecord,
  submitted,
}: {
  readonly lifterRecord: LifterRecord
  readonly submitted: PlannedWorkout.Submitted
}): LifterRecord => {
  const written = submitted.exerciseRequestProgresses.flatMap(({ current, next }) => [
    current,
    ...Arr.fromOption(next),
  ])
  const writtenIds = new Set(written.map(({ id }) => id))
  return {
    ...lifterRecord,
    exerciseRequests: [
      ...lifterRecord.exerciseRequests.filter(({ id }) => !writtenIds.has(id)),
      ...written,
    ],
    workoutProcedures: [...lifterRecord.workoutProcedures, submitted.workoutProcedure],
    exerciseSetObservations: [
      ...lifterRecord.exerciseSetObservations,
      ...submitted.exerciseSetObservations,
    ],
    heartRateObservations: [
      ...lifterRecord.heartRateObservations,
      ...submitted.heartRateObservations,
    ],
  }
}

/** The lifter's record once the workout due is submitted with `setRepsByExerciseId` and written. */
const afterWorkout = ({
  lifterRecord,
  setRepsByExerciseId,
}: {
  readonly lifterRecord: LifterRecord
  readonly setRepsByExerciseId: SetRepsByExerciseId
}): LifterRecord =>
  withSubmitted({
    lifterRecord,
    submitted: submittedOf({ lifterRecord, setRepsByExerciseId }),
  })

/** A set as it was paced. */
interface PacedSet {
  readonly reps: number
  /** Seconds from the end of the set before it, or the workout's start; negative when the two overlap. */
  readonly restSeconds: number
  readonly tookSeconds: number
  /** Whether when it was done is on the record. */
  readonly isTimed: boolean
  /** Whether every rep was made with clean form; clean when not said. */
  readonly isClean?: boolean
}

/**
 * The lifter's record once the workout due is submitted with
 * `pacedSetsByExerciseId` and written: its sets one after another, lift by
 * lift in the order given.
 */
const afterPacedWorkout = ({
  lifterRecord,
  pacedSetsByExerciseId,
}: {
  readonly lifterRecord: LifterRecord
  readonly pacedSetsByExerciseId: Readonly<Record<string, readonly PacedSet[]>>
}): LifterRecord => {
  const workoutStart = lifterWorkoutStartAt(lifterRecord.workoutProcedures.length)
  const [, performedSetsByLift] = Arr.mapAccum(
    Object.entries(pacedSetsByExerciseId),
    workoutStart,
    (liftBeforeEnd, [exerciseId, pacedSets]) => {
      const [liftEnd, performedSets] = Arr.mapAccum(
        pacedSets,
        liftBeforeEnd,
        (setBeforeEnd, { reps, restSeconds, tookSeconds, isTimed, isClean = true }) => {
          const start = DateTime.add(setBeforeEnd, { seconds: restSeconds })
          const end = DateTime.add(start, { seconds: tookSeconds })
          return [
            end,
            { reps, isClean, span: isTimed ? Option.some({ start, end }) : Option.none() },
          ]
        }
      )
      return [liftEnd, [exerciseId, performedSets] as const]
    }
  )
  return withSubmitted({
    lifterRecord,
    submitted: submittedSetsOf({
      lifterRecord,
      setsByExerciseId: Object.fromEntries(performedSetsByLift),
    }),
  })
}

/**
 * The lifter's record as an app that logs several attempts at one lift in one
 * workout would have written it: every workout's sets in the first workout,
 * which carries out the `ExerciseRequest`s of them all.
 */
const inOneWorkout = (lifterRecord: LifterRecord): LifterRecord => {
  const { workoutProcedures, exerciseSetObservations } = lifterRecord
  const firstWorkoutProcedure = someOrFail(Arr.head(workoutProcedures))
  const basedOn = workoutProcedures.flatMap((workoutProcedure) => workoutProcedure.basedOn)
  return {
    ...lifterRecord,
    workoutProcedures: [
      {
        ...firstWorkoutProcedure,
        basedOn: Arr.isNonEmptyReadonlyArray(basedOn) ? basedOn : firstWorkoutProcedure.basedOn,
      },
    ],
    exerciseSetObservations: exerciseSetObservations.map((exerciseSetObservation) => ({
      ...exerciseSetObservation,
      partOf: [
        IdentifierAndReference.referenceTo({
          resourceType: 'Procedure',
          id: firstWorkoutProcedure.id,
        }),
      ],
    })),
  }
}

/** `resources` with each of `written` in place of the one stored under its id, or added after them. */
const withWritten = <Resource extends { readonly id: string }>(
  resources: readonly Resource[],
  written: readonly Resource[]
): readonly Resource[] => {
  const writtenIds = new Set(written.map(({ id }) => id))
  return [...resources.filter(({ id }) => !writtenIds.has(id)), ...written]
}

/** `resources` without those stored under the ids of `withdrawn`: a read leaves withdrawn resources out. */
const withoutWithdrawn = <Resource extends { readonly id: string }>(
  resources: readonly Resource[],
  withdrawn: readonly { readonly id: string }[]
): readonly Resource[] => {
  const withdrawnIds = new Set(withdrawn.map(({ id }) => id))
  return resources.filter(({ id }) => !withdrawnIds.has(id))
}

/** The lifter's record as it reads once what `removed` writes is written: nothing withdrawn is in it. */
const withRemoved = ({
  lifterRecord,
  removed,
}: {
  readonly lifterRecord: LifterRecord
  readonly removed: SubmittedWorkout.Removed
}): LifterRecord => ({
  ...lifterRecord,
  exerciseRequests: withWritten(
    withoutWithdrawn(lifterRecord.exerciseRequests, removed.withdrawnExerciseRequests),
    removed.reopenedExerciseRequests
  ),
  workoutProcedures: withoutWithdrawn(lifterRecord.workoutProcedures, [removed.withdrawnProcedure]),
  exerciseSetObservations: withoutWithdrawn(
    lifterRecord.exerciseSetObservations,
    removed.withdrawnObservations
  ),
  heartRateObservations: withoutWithdrawn(
    lifterRecord.heartRateObservations,
    removed.withdrawnObservations
  ),
})

/** The lifter's record as it reads once what `corrected` writes is written: nothing withdrawn is in it. */
const withCorrected = ({
  lifterRecord,
  corrected,
}: {
  readonly lifterRecord: LifterRecord
  readonly corrected: SubmittedWorkout.Corrected
}): LifterRecord => ({
  ...lifterRecord,
  exerciseRequests: withWritten(
    withoutWithdrawn(lifterRecord.exerciseRequests, corrected.withdrawnExerciseRequests),
    [
      ...corrected.reopenedExerciseRequests,
      ...corrected.submitted.exerciseRequestProgresses.flatMap(({ decision, current, next }) =>
        decision === 'hold' ? [] : [current, ...Arr.fromOption(next)]
      ),
    ]
  ),
  workoutProcedures: withWritten(lifterRecord.workoutProcedures, [
    corrected.submitted.workoutProcedure,
  ]),
  exerciseSetObservations: withWritten(
    withoutWithdrawn(lifterRecord.exerciseSetObservations, corrected.withdrawnObservations),
    corrected.submitted.exerciseSetObservations
  ),
})

/**
 * The lifter's record once they leave its training plan definition for
 * `trainingPlanDefinition` at `startingLoads`
 * (`ExerciseRequest.changeTrainingPlanDefinition`), each new `ServiceRequest`
 * stored as `sr-<workouts so far>-change-<exercise id>`.
 */
const afterTrainingPlanDefinitionChange = ({
  lifterRecord,
  trainingPlanDefinition,
  startingLoads,
}: {
  readonly lifterRecord: LifterRecord
  readonly trainingPlanDefinition: TrainingPlanDefinition.Type
  readonly startingLoads: ExerciseRequest.StartingLoads
}): LifterRecord => {
  const { revokedExerciseRequests, startedExerciseRequests } = made(
    ExerciseRequest.changeTrainingPlanDefinition({
      exerciseRequests: lifterRecord.exerciseRequests,
      subject: SUBJECT,
      trainingPlanDefinition,
      startingLoads,
      mintServiceRequestId: (exerciseId) =>
        `sr-${lifterRecord.workoutProcedures.length}-change-${exerciseId}`,
      authoredOn: AUTHORED_ON,
    })
  )
  const revokedIds = new Set(revokedExerciseRequests.map(({ id }) => id))
  return {
    ...lifterRecord,
    trainingPlanDefinition,
    exerciseRequests: [
      ...lifterRecord.exerciseRequests.filter(({ id }) => !revokedIds.has(id)),
      ...revokedExerciseRequests,
      ...startedExerciseRequests,
    ],
  }
}

/**
 * The lifter's record once the load of the exercise `exerciseId` of the
 * workout due is changed by hand to `value`, in its unit, and written: the
 * next `ServiceRequest` stored as `sr-changed-<exercise id>`.
 */
const afterLoadChange = ({
  lifterRecord,
  exerciseId,
  value,
}: {
  readonly lifterRecord: LifterRecord
  readonly exerciseId: string
  readonly value: number
}): LifterRecord => {
  const plannedWorkoutExercise = Option.getOrThrow(
    Arr.findFirst(
      plannedWorkoutOf(lifterRecord).plannedWorkoutExercises,
      (planned) => PlannedWorkout.exerciseIdOf(planned) === exerciseId
    )
  )
  const { current, next } = made(
    ExerciseRequest.changeLoad({
      exerciseRequest: plannedWorkoutExercise.exerciseRequest,
      progressionRule: TrainingPlanDefinition.Exercise.progressionRuleOf(
        plannedWorkoutExercise.trainingPlanDefinitionExercise
      ),
      load: made(
        Load.withValue(ExerciseRequest.loadOf(plannedWorkoutExercise.exerciseRequest), value)
      ),
      nextServiceRequestId: `sr-changed-${exerciseId}`,
      authoredOn: AUTHORED_ON,
    })
  )
  return {
    ...lifterRecord,
    exerciseRequests: [
      ...lifterRecord.exerciseRequests.filter(({ id }) => id !== current.id),
      current,
      next,
    ],
  }
}

/** The latest submitted workout of a record that has one, read back whole. */
const latestSubmittedWorkoutOf = (lifterRecord: LifterRecord): SubmittedWorkout.Type =>
  someOrFail(made(SubmittedWorkout.latest(lifterRecord)))

/** An edit of a training plan definition in place: what each day and exercise becomes; a part left out stays as it is. */
interface InPlaceEdit {
  readonly dayLabelOf?: (label: string) => string
  /** Whether a day still runs an exercise; a day must keep one. */
  readonly keepsExercise?: (exerciseId: string, dayLabel: string) => boolean
  readonly nameOf?: (exerciseId: string, name: string) => string
  readonly setsOf?: (exerciseId: string, sets: number) => number
  readonly incrementOf?: (exerciseId: string, increment: number) => number
}

/**
 * `trainingPlanDefinition` rewritten under its own id, and so its url, as an
 * edit in place leaves it: each day and each exercise as `edit` says, made
 * again through the `make`s.
 */
const editedInPlace = (
  trainingPlanDefinition: TrainingPlanDefinition.Type,
  edit: InPlaceEdit
): TrainingPlanDefinition.Type =>
  made(
    TrainingPlanDefinition.make({
      planDefinitionId: trainingPlanDefinition.id,
      title: trainingPlanDefinition.title,
      trainingPlanDefinitionDays: TrainingPlanDefinition.daysOf(trainingPlanDefinition).map(
        (day) => {
          const dayLabel = TrainingPlanDefinition.Day.labelOf(day)
          return made(
            TrainingPlanDefinition.Day.make({
              label: (edit.dayLabelOf ?? ((label) => label))(dayLabel),
              trainingPlanDefinitionExercises: TrainingPlanDefinition.Day.exercisesOf(day)
                .filter((exercise) =>
                  (edit.keepsExercise ?? (() => true))(
                    TrainingPlanDefinition.Exercise.exerciseIdOf(exercise),
                    dayLabel
                  )
                )
                .map((exercise) => {
                  const exerciseId = TrainingPlanDefinition.Exercise.exerciseIdOf(exercise)
                  const rule = TrainingPlanDefinition.Exercise.progressionRuleOf(exercise)
                  const increment = TrainingPlanDefinition.ProgressionRule.incrementOf(rule)
                  const sets = TrainingPlanDefinition.Exercise.setsOf(exercise)
                  return made(
                    TrainingPlanDefinition.Exercise.make({
                      exerciseConcept: made(
                        ExerciseConcept.make({
                          id: exerciseId,
                          name: (edit.nameOf ?? ((_, name) => name))(
                            exerciseId,
                            ExerciseConcept.nameOf(
                              TrainingPlanDefinition.Exercise.exerciseConceptOf(exercise)
                            )
                          ),
                        })
                      ),
                      sets: (edit.setsOf ?? (() => sets))(exerciseId, sets),
                      reps: TrainingPlanDefinition.Exercise.repsOf(exercise),
                      progressionRule: made(
                        TrainingPlanDefinition.ProgressionRule.make({
                          unit: TrainingPlanDefinition.ProgressionRule.unitOf(rule),
                          increment: (edit.incrementOf ?? (() => increment))(exerciseId, increment),
                          failuresBeforeDeload:
                            TrainingPlanDefinition.ProgressionRule.failuresBeforeDeloadOf(rule),
                          deloadFraction:
                            TrainingPlanDefinition.ProgressionRule.deloadFractionOf(rule),
                          minimumLoad: TrainingPlanDefinition.ProgressionRule.minimumLoadOf(rule),
                          loadStep: TrainingPlanDefinition.ProgressionRule.loadStepOf(rule),
                        })
                      ),
                    })
                  )
                }),
            })
          )
        }
      ),
    })
  )

/**
 * A one-day training plan definition, stored as `plan-kg`, running the squat
 * 5×5 in kilograms: +2.5 kg a success, a 10% deload after three failures in
 * 2.5 kg steps, never under the 20 kg bar.
 */
const squatInKilograms: TrainingPlanDefinition.Type = made(
  TrainingPlanDefinition.make({
    planDefinitionId: 'plan-kg',
    title: 'Squat in kilograms',
    trainingPlanDefinitionDays: [
      made(
        TrainingPlanDefinition.Day.make({
          label: 'A',
          trainingPlanDefinitionExercises: [
            made(
              TrainingPlanDefinition.Exercise.make({
                exerciseConcept: StrongLifts5x5.EXERCISES.squat,
                sets: 5,
                reps: 5,
                progressionRule: made(
                  TrainingPlanDefinition.ProgressionRule.make({
                    unit: 'kg',
                    increment: 2.5,
                    failuresBeforeDeload: 3,
                    deloadFraction: 0.1,
                    minimumLoad: 20,
                    loadStep: 2.5,
                  })
                ),
              })
            ),
          ],
        })
      ),
    ],
  })
)

export {
  afterPacedWorkout,
  afterLoadChange,
  afterTrainingPlanDefinitionChange,
  afterWorkout,
  amountArb,
  cleanUntimedSetsOf,
  editedInPlace,
  latestSubmittedWorkoutOf,
  lifterWorkoutStartAt,
  AUTHORED_ON,
  deloadCaseArb,
  exerciseConceptArb,
  exerciseIdArb,
  exerciseRequestArb,
  exerciseRequestAt,
  failedRepsArb,
  fewFailuresCaseArb,
  incrementCaseArb,
  inOneWorkout,
  instantArb,
  issueMessagesOf,
  issuePathsOf,
  loadUnitArb,
  made,
  notCleanOf,
  nonEmptyTrimmedStringArb,
  trainingPlanDefinitionArb,
  trainingPlanDefinitionExerciseArb,
  progressionCaseArb,
  progressionRuleArb,
  progressionRuleInputArb,
  trainingPlanDefinitionExerciseAndRequestArb,
  completedWorkoutAt,
  performedWorkoutAt,
  exerciseSetObservationAt,
  smallTrainingPlanDefinitionArb,
  someOrFail,
  startedWorkoutAt,
  WORKOUT_LENGTH_MS,
  startingLoadsAtFloorOf,
  squatInKilograms,
  startedLifterRecord,
  submittedOf,
  submittedSetsOf,
  SUBJECT,
  plannedWorkoutOf,
  withCorrected,
  withRemoved,
  withSetsTimed,
  withSubmitted,
  successfulRepsArb,
  throughWire,
  dayLabelArb,
}
export type {
  PacedSet,
  InPlaceEdit,
  LifterRecord,
  PerformedWorkout,
  ProgressionCase,
  SetRepsByExerciseId,
  TrainingPlanDefinitionExerciseAndRequest,
}
