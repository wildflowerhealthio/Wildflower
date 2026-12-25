import {
  BarLoading,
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
  /**
   * The names the watch may show them under, best first: the given name when
   * the record has one, then longer forms that tell two lifters apart
   * ({@link watchNamesOf}).
   */
  readonly watchNames: Arr.NonEmptyReadonlyArray<string>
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
  /** The title of the program the lifter follows. */
  readonly programTitle: string
  /** The label of the day due. */
  readonly dayLabel: string
  /** The day's exercises in its order, each with the `ExerciseRequest` it was read from. */
  readonly plannedExercises: ReadonlyArray<Session.ExerciseOfPlannedWorkoutOfRecord>
}

/**
 * One chosen lifter's workout due:
 *
 * - `Planned` — their record plans it.
 * - `NoProgram` — they have no active request: they follow no program.
 * - `ProgramNotReadable` — they have active requests, and the program those
 *   follow is not among the ones the read could use.
 * - `ExercisesNotRequestedOnce` — the day due has exercises with no active
 *   request, or several, so there is no one load to lift.
 */
type WorkoutDue = Data.TaggedEnum<{
  Planned: PlannedLifter
  NoProgram: { readonly patient: Patient }
  ProgramNotReadable: { readonly patient: Patient }
  ExercisesNotRequestedOnce: {
    readonly patient: Patient
    readonly dayLabel: string
    readonly exercises: Arr.NonEmptyReadonlyArray<ExerciseNotRequestedOnce>
  }
}>

const { Planned, NoProgram, ProgramNotReadable, ExercisesNotRequestedOnce, $is } =
  Data.taggedEnum<WorkoutDue>()

/** The lifter's current program as their record holds it: what `PlannedWorkout.make` takes. */
type CurrentTraining = Parameters<typeof PlannedWorkout.make>[0]

/**
 * What a read of a lifter's training record holds of the program they
 * follow: `strength-record`'s `TrainingRecord`, as far as the workout due
 * reads it.
 */
interface TrainingRead {
  /** The current program; `None` when no request is active, or its program was not found. */
  readonly current: Option.Option<CurrentTraining>
  /** The url the active requests instantiate when no readable program carries it. */
  readonly missingTrainingPlanDefinitionUrl: Option.Option<string>
}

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
 * `patient`'s workout due, from what a read of their training record holds:
 * the workout `PlannedWorkout.make` plans, or why there is none to send.
 */
const make = (patient: Patient, trainingRead: TrainingRead): WorkoutDue =>
  Option.match(trainingRead.current, {
    onNone: () =>
      Option.isSome(trainingRead.missingTrainingPlanDefinitionUrl)
        ? ProgramNotReadable({ patient })
        : NoProgram({ patient }),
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
            programTitle: plannedWorkout.trainingPlanDefinition.title,
            dayLabel: TrainingPlanDefinition.Day.labelOf(plannedWorkout.trainingPlanDefinitionDay),
            plannedExercises: plannedExercisesOf(plannedWorkout),
          }),
      }),
  })

/** The lifters whose records plan a workout, in the order chosen. */
const plannedLiftersOf = (workoutsDue: ReadonlyArray<WorkoutDue>): ReadonlyArray<PlannedLifter> =>
  workoutsDue.filter($is('Planned'))

/**
 * Whether the chosen lifters' records plan different workouts: another
 * program, by its title, or another day of it, by its label. They lift one
 * workout together, so the page sends no session of them all. Lifters due
 * the same day of the same program make one session even when one's day has
 * an exercise the other's lacks (`Session.make`).
 *
 * @remarks
 * The program is told by its title, not its url: Strength stores each
 * lifter's program as their own `PlanDefinition`, so two lifters on one
 * program never share a url.
 */
const areDueDifferentWorkouts = (workoutsDue: ReadonlyArray<WorkoutDue>): boolean =>
  pipe(
    plannedLiftersOf(workoutsDue),
    Arr.matchLeft({
      onEmpty: () => false,
      onNonEmpty: (first, rest) =>
        rest.some(
          ({ programTitle, dayLabel }) =>
            programTitle !== first.programTitle || dayLabel !== first.dayLabel
        ),
    })
  )

/**
 * The lifters of each session the page offers to send: all the chosen
 * lifters as one session when every record plans the same workout; otherwise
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

/** Whether the watch shows no two of `names` alike. */
const areToldApartOnWatch = (names: ReadonlyArray<string>): boolean =>
  names.every((name, index) =>
    names.slice(0, index).every((earlier) => !Session.isSameLifterNameOnWatch(earlier, name))
  )

/** How many bytes of UTF-8 `text` takes. */
const utf8LengthOf = (text: string): number => new TextEncoder().encode(text).length

/** The whole characters of `text` that fit `maxBytes` of UTF-8. */
const cutToBytes = (text: string, maxBytes: number): string => {
  let fitting = ''
  for (const character of text) {
    if (utf8LengthOf(fitting + character) > maxBytes) {
      break
    }
    fitting += character
  }
  return fitting
}

/**
 * The name the watch shows for each lifter, no two alike on the watch, which
 * shows the first `Session.LIFTER_NAME_BYTES` bytes: each lifter's best
 * {@link Patient.watchNames} entry when those are told apart there, else
 * their next, and so on down the lists; and when no entries are, the best
 * name cut short with the lifter's place in the session after it, `Ruth 1`
 * and `Ruth 2`.
 */
const watchNamesOf = (lifters: ReadonlyArray<PlannedLifter>): ReadonlyArray<string> => {
  const choiceCount = Math.max(...lifters.map(({ patient }) => patient.watchNames.length))
  const numbered = lifters.map(({ patient }, lifterIndex) => {
    const place = ` ${lifterIndex + 1}`
    return (
      cutToBytes(
        Arr.headNonEmpty(patient.watchNames),
        Session.LIFTER_NAME_BYTES - utf8LengthOf(place)
      ) + place
    )
  })
  return pipe(
    Arr.makeBy(choiceCount, (choice) =>
      lifters.map(
        ({ patient }) => patient.watchNames[choice] ?? Arr.lastNonEmpty(patient.watchNames)
      )
    ),
    Arr.findFirst(areToldApartOnWatch),
    Option.getOrElse(() => numbered)
  )
}

/**
 * The session `lifters` make under `sessionId` (`Session.makeOfRecords`):
 * each lifter under the name the watch shows, with their Patient, and each
 * planned exercise with its `ExerciseRequest`, on `strength-core`'s
 * `BarLoading.COMMON_BAR` for the unit of the first lifter's loads: a
 * lifter's record holds the loads and their unit, and no bar.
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
    barWeight: { value: Load.valueOf(BarLoading.COMMON_BAR[barUnit]), unit: barUnit },
    lifters: lifters.map(({ patient, plannedExercises }, lifterIndex) => ({
      lifter: {
        name: watchNames[lifterIndex] ?? Arr.headNonEmpty(patient.watchNames),
        patientId: patient.patientId,
      },
      plannedExercises,
    })),
  })
}

export { areDueDifferentWorkouts, liftersOfEachSession, make, toSession }
export type {
  CurrentTraining,
  ExerciseNotRequestedOnce,
  Patient,
  PlannedLifter,
  TrainingRead,
  WorkoutDue as Type,
}
