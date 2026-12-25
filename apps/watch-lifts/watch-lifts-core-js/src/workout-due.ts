import {
  ExerciseConcept,
  ExerciseRequest,
  Load,
  PlannedWorkout,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, Data, Either, Option, pipe } from 'effect'

import * as Session from './session.ts'

/**
 * What one chosen lifter's record says about the workout due, and the session
 * the chosen lifters' workouts make.
 *
 * @remarks
 * A namespace module — consumers speak `WorkoutDue.Type`, `WorkoutDue.make`,
 * `WorkoutDue.liftersOfEachSession`, `WorkoutDue.toSession`,
 * `WorkoutDue.areDueDifferentWorkouts`.
 *
 * For the settings page, not the ES5 `pkjs` entry: it reads
 * `strength-core`'s planned workout, which needs Effect.
 *
 * @packageDocumentation
 */

/** A person on the server who may lift. */
interface Patient {
  /** The id of their `Patient`. */
  readonly patientId: string
  /** Their name as the page lists them. */
  readonly displayName: string
  /** Their name as the watch shows it: the given name when the record has one. */
  readonly watchName: string
}

/** An exercise of the day due that the lifter has no one active request at. */
interface ExerciseNotRequestedOnce {
  /** The exercise's name, or its id when the program does not name it. */
  readonly name: string
  /** How many active requests the lifter has at it: none, or several. */
  readonly activeRequestCount: number
}

/** A lifter whose record plans the workout due. */
interface PlannedLifter {
  readonly patient: Patient
  /** The label of the day due. */
  readonly dayLabel: string
  /** The day's exercises in its order, each with the `ExerciseRequest` it was read from. */
  readonly plannedExercises: ReadonlyArray<Session.ExerciseOfPlannedWorkoutOfRecord>
}

/**
 * One chosen lifter's workout due:
 *
 * - `Planned` — their record plans it.
 * - `NoProgram` — they follow no program the record holds.
 * - `ExercisesNotRequestedOnce` — the day due has exercises with no active
 *   request, or several, so there is no one load to lift.
 */
type WorkoutDue = Data.TaggedEnum<{
  Planned: PlannedLifter
  NoProgram: { readonly patient: Patient }
  ExercisesNotRequestedOnce: {
    readonly patient: Patient
    readonly dayLabel: string
    readonly exercises: Arr.NonEmptyReadonlyArray<ExerciseNotRequestedOnce>
  }
}>

const { Planned, NoProgram, ExercisesNotRequestedOnce, $is } = Data.taggedEnum<WorkoutDue>()

/** The lifter's current program as their record holds it: what `PlannedWorkout.make` takes. */
type CurrentTraining = Parameters<typeof PlannedWorkout.make>[0]

/** The name the program gives the exercise `exerciseId`, else the id. */
const exerciseNameOf = (
  trainingPlanDefinition: TrainingPlanDefinition.Type,
  exerciseId: string
): string =>
  pipe(
    TrainingPlanDefinition.exercisesOf(trainingPlanDefinition),
    Arr.findFirst(
      (exercise) => TrainingPlanDefinition.Exercise.exerciseIdOf(exercise) === exerciseId
    ),
    Option.map((exercise) =>
      ExerciseConcept.nameOf(TrainingPlanDefinition.Exercise.exerciseConceptOf(exercise))
    ),
    Option.getOrElse(() => exerciseId)
  )

/** The exercises of `plannedWorkout` as a session takes them. */
const plannedExercisesOf = (
  plannedWorkout: PlannedWorkout.Type
): ReadonlyArray<Session.ExerciseOfPlannedWorkoutOfRecord> =>
  plannedWorkout.plannedWorkoutExercises.map((plannedWorkoutExercise) => {
    const { exerciseRequest } = plannedWorkoutExercise
    const load = ExerciseRequest.loadOf(exerciseRequest)
    return {
      exerciseId: PlannedWorkout.exerciseIdOf(plannedWorkoutExercise),
      name: ExerciseConcept.nameOf(ExerciseRequest.exerciseOf(exerciseRequest)),
      load: { value: Load.valueOf(load), unit: Load.unitOf(load) },
      sets: ExerciseRequest.setsOf(exerciseRequest),
      reps: ExerciseRequest.repsOf(exerciseRequest),
      exerciseRequestId: exerciseRequest.id,
    }
  })

/**
 * `patient`'s workout due, from the current program their record holds
 * (`None` when it holds none): the workout `PlannedWorkout.make` plans, or
 * why there is none to send.
 */
const make = (patient: Patient, currentTraining: Option.Option<CurrentTraining>): WorkoutDue =>
  Option.match(currentTraining, {
    onNone: () => NoProgram({ patient }),
    onSome: (current) =>
      Either.match(PlannedWorkout.make(current), {
        onLeft: (notRequestedOnce) =>
          ExercisesNotRequestedOnce({
            patient,
            dayLabel: notRequestedOnce.dayLabel,
            exercises: Arr.map(notRequestedOnce.exercises, ({ exerciseId, serviceRequestIds }) => ({
              name: exerciseNameOf(current.trainingPlanDefinition, exerciseId),
              activeRequestCount: serviceRequestIds.length,
            })),
          }),
        onRight: (plannedWorkout) =>
          Planned({
            patient,
            dayLabel: TrainingPlanDefinition.Day.labelOf(plannedWorkout.trainingPlanDefinitionDay),
            plannedExercises: plannedExercisesOf(plannedWorkout),
          }),
      }),
  })

/** The lifters whose records plan a workout, in the order chosen. */
const plannedLiftersOf = (workoutsDue: ReadonlyArray<WorkoutDue>): ReadonlyArray<PlannedLifter> =>
  workoutsDue.filter($is('Planned'))

/**
 * Whether the chosen lifters' records plan different days: they lift one
 * workout together, so the page sends no session of them all. Lifters due the
 * same day make one session even when one's day has an exercise the other's
 * lacks (`Session.make`).
 */
const areDueDifferentWorkouts = (workoutsDue: ReadonlyArray<WorkoutDue>): boolean =>
  pipe(
    plannedLiftersOf(workoutsDue),
    Arr.matchLeft({
      onEmpty: () => false,
      onNonEmpty: (first, rest) => rest.some(({ dayLabel }) => dayLabel !== first.dayLabel),
    })
  )

/**
 * The lifters of each session the page offers to send: all the chosen
 * lifters as one session when every record plans the same day; otherwise
 * each planned lifter alone, in the order chosen. More lifters than one
 * session holds (`Session.MAX_LIFTERS`) are also offered each alone.
 */
const liftersOfEachSession = (
  workoutsDue: ReadonlyArray<WorkoutDue>
): ReadonlyArray<Arr.NonEmptyReadonlyArray<PlannedLifter>> => {
  const plannedLifters = plannedLiftersOf(workoutsDue)
  const everyLifterLiftsTogether =
    plannedLifters.length === workoutsDue.length &&
    plannedLifters.length <= Session.MAX_LIFTERS &&
    !areDueDifferentWorkouts(workoutsDue)
  return Arr.isNonEmptyReadonlyArray(plannedLifters) && everyLifterLiftsTogether
    ? [plannedLifters]
    : plannedLifters.map((plannedLifter) => Arr.of(plannedLifter))
}

/**
 * The empty bar a session made from records is loaded onto: the common
 * barbell for the unit. A lifter's record holds the loads and their unit, and
 * no bar.
 */
const COMMON_BAR_WEIGHT: Readonly<Record<Session.LoadUnit, number>> = { '[lb_av]': 45, kg: 20 }

/**
 * The name the watch shows for each lifter: their {@link Patient.watchName},
 * or, when two would read the same, the name the page lists each by.
 */
const watchNamesOf = (lifters: ReadonlyArray<PlannedLifter>): ReadonlyArray<string> => {
  const watchNames = lifters.map(({ patient }) => patient.watchName)
  return Arr.dedupe(watchNames).length === watchNames.length
    ? watchNames
    : lifters.map(({ patient }) => patient.displayName)
}

/**
 * The session `lifters` make under `sessionId` (`Session.makeOfRecords`):
 * each lifter under the name the watch shows, with their Patient, and each
 * planned exercise with its `ExerciseRequest`, on the
 * {@link COMMON_BAR_WEIGHT} for the unit of the first lifter's loads.
 *
 * @returns The session, or `Session.make`'s refusal
 */
const toSession = (
  lifters: Arr.NonEmptyReadonlyArray<PlannedLifter>,
  sessionId: string
): Session.OfRecords | Session.NotOneSession => {
  const barUnit = pipe(
    Arr.head(Arr.headNonEmpty(lifters).plannedExercises),
    Option.match({
      onNone: (): Session.LoadUnit => '[lb_av]',
      onSome: ({ load }) => load.unit,
    })
  )
  const watchNames = watchNamesOf(lifters)
  return Session.makeOfRecords({
    id: sessionId,
    barWeight: { value: COMMON_BAR_WEIGHT[barUnit], unit: barUnit },
    lifters: lifters.map(({ patient, plannedExercises }, lifterIndex) => ({
      lifter: {
        name: watchNames[lifterIndex] ?? patient.watchName,
        patientId: patient.patientId,
      },
      plannedExercises,
    })),
  })
}

export { areDueDifferentWorkouts, COMMON_BAR_WEIGHT, liftersOfEachSession, make, toSession }
export type {
  CurrentTraining,
  ExerciseNotRequestedOnce,
  Patient,
  PlannedLifter,
  WorkoutDue as Type,
}
