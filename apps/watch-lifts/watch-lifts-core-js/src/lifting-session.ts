import {
  ExerciseConcept,
  ExerciseRequest,
  Load,
  PlannedWorkout,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, type Either, type ParseResult, Schema } from 'effect'

/**
 * The session the settings page sends: who is lifting and, for each lifter,
 * the workout due on their record, exercise by exercise.
 *
 * @remarks
 * A namespace module — consumers speak `LiftingSession.Schema`,
 * `LiftingSession.Type`, `LiftingSession.lifterOf`, `LiftingSession.toJson`.
 *
 * It holds what the watch draws (names, loads, sets × reps) and what writing
 * the finished workout back needs to find the same workout again: each
 * lifter's patient id, the canonical url of the program and the label of the
 * day, and per exercise the id of the `ServiceRequest` the sets are performed
 * against. Plain values only, so it survives JSON as it is.
 *
 * @packageDocumentation
 */

/** A load on the bar: an amount in pounds (UCUM `[lb_av]`) or kilograms. */
const SessionLoadSchema = Schema.Struct({
  /** The amount, finite and `≥ 0`; halves and smaller are kept. */
  value: Schema.Finite.pipe(Schema.nonNegative()),
  /** The UCUM code of the unit, as `strength-core`'s `Load.unitOf` reads it. */
  unit: Load.UnitSchema,
})

/** One exercise of a lifter's workout, as it is performed. */
const SessionExerciseSchema = Schema.Struct({
  /** The exercise's id, a slug (`bench-press`): `ExerciseConcept.idOf`. */
  exerciseId: Schema.NonEmptyString,
  /** The name a person reads. */
  name: Schema.NonEmptyString,
  load: SessionLoadSchema,
  /** How many sets are asked for. */
  sets: Schema.Int.pipe(Schema.positive()),
  /** How many reps each set asks for. */
  reps: Schema.Int.pipe(Schema.positive()),
  /** The id of the lifter's active `ServiceRequest` at the exercise, which the sets are performed against. */
  serviceRequestId: Schema.NonEmptyString,
  /** How many of the latest attempts at this load failed in a row. */
  consecutiveFailures: Schema.Int.pipe(Schema.nonNegative()),
})

/** One exercise of a lifter's workout. */
type SessionExercise = typeof SessionExerciseSchema.Type

/** One lifter and the workout due on their record. */
const SessionLifterSchema = Schema.Struct({
  /** The id of the lifter's `Patient`. */
  patientId: Schema.NonEmptyString,
  /** The lifter's name as the page shows it. */
  displayName: Schema.NonEmptyString,
  /** The canonical url of the program the workout is a day of. */
  trainingPlanDefinitionUrl: Schema.NonEmptyString,
  /** The label of the day due. */
  dayLabel: Schema.NonEmptyString,
  /** The day's exercises, in the order they are performed. */
  exercises: Schema.Array(SessionExerciseSchema).pipe(Schema.minItems(1)),
})

/** One lifter and the workout due on their record. */
type SessionLifter = typeof SessionLifterSchema.Type

/** How many lifters share one bar, and so one session, at most. */
const MAX_LIFTERS = 2

/** One or two lifters, each with the workout due on their record. */
const LiftingSessionSchema = Schema.Struct({
  lifters: Schema.NonEmptyArray(SessionLifterSchema).pipe(Schema.maxItems(MAX_LIFTERS)),
})

/** One or two lifters, each with the workout due on their record. */
type Type = typeof LiftingSessionSchema.Type

/** A person on the server who may lift: their `Patient` id and the name the page shows. */
interface Patient {
  readonly patientId: string
  readonly displayName: string
}

/** `patient` with `plannedWorkout`, the workout due on their record, as the session carries it. */
const lifterOf = (patient: Patient, plannedWorkout: PlannedWorkout.Type): SessionLifter => ({
  patientId: patient.patientId,
  displayName: patient.displayName,
  trainingPlanDefinitionUrl: plannedWorkout.trainingPlanDefinition.url,
  dayLabel: TrainingPlanDefinition.Day.labelOf(plannedWorkout.trainingPlanDefinitionDay),
  exercises: plannedWorkout.plannedWorkoutExercises.map(
    (plannedWorkoutExercise): SessionExercise => {
      const { exerciseRequest } = plannedWorkoutExercise
      const load = ExerciseRequest.loadOf(exerciseRequest)
      return {
        exerciseId: PlannedWorkout.exerciseIdOf(plannedWorkoutExercise),
        name: ExerciseConcept.nameOf(ExerciseRequest.exerciseOf(exerciseRequest)),
        load: { value: Load.valueOf(load), unit: Load.unitOf(load) },
        sets: ExerciseRequest.setsOf(exerciseRequest),
        reps: ExerciseRequest.repsOf(exerciseRequest),
        serviceRequestId: exerciseRequest.id,
        consecutiveFailures: PlannedWorkout.consecutiveFailuresOf(plannedWorkoutExercise),
      }
    }
  ),
})

/**
 * Whether two lifters are due the same workout: the same day label, running
 * the same exercises in the same order. Loads, and sets × reps, are each
 * lifter's own.
 */
const isSameWorkout = (left: SessionLifter, right: SessionLifter): boolean =>
  left.dayLabel === right.dayLabel &&
  Arr.getEquivalence<string>((a, b) => a === b)(
    left.exercises.map(({ exerciseId }) => exerciseId),
    right.exercises.map(({ exerciseId }) => exerciseId)
  )

/** The session as JSON. */
const toJson: (session: Type) => string = Schema.encodeSync(Schema.parseJson(LiftingSessionSchema))

/** Decodes the JSON {@link toJson} writes, or fails when it is not a session. */
const fromJson: (json: string) => Either.Either<Type, ParseResult.ParseError> =
  Schema.decodeUnknownEither(Schema.parseJson(LiftingSessionSchema))

export {
  fromJson,
  isSameWorkout,
  lifterOf,
  LiftingSessionSchema as Schema,
  MAX_LIFTERS,
  SessionExerciseSchema as ExerciseSchema,
  SessionLifterSchema as LifterSchema,
  toJson,
}
export type { Patient, SessionExercise as Exercise, SessionLifter as Lifter, Type }
