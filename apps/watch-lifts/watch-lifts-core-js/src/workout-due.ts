import {
  ExerciseConcept,
  PlannedWorkout,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, Data, Either, Option, pipe } from 'effect'

import * as LiftingSession from './lifting-session.ts'

/**
 * What one chosen lifter's record says about the workout due, and which
 * sessions the chosen lifters' workouts can be sent as.
 *
 * @remarks
 * A namespace module — consumers speak `WorkoutDue.Type`, `WorkoutDue.make`,
 * `WorkoutDue.sessionsOf`, `WorkoutDue.areDueDifferentWorkouts`.
 *
 * @packageDocumentation
 */

/** An exercise of the day due that the lifter has no one active request at. */
interface ExerciseNotRequestedOnce {
  /** The exercise's name, or its id when the program does not name it. */
  readonly name: string
  /** How many active requests the lifter has at it: none, or several. */
  readonly activeRequestCount: number
}

/**
 * One chosen lifter's workout due:
 *
 * - `Planned` — their record plans it: the lifter as a session carries them.
 * - `NoProgram` — they follow no program the record holds.
 * - `ExercisesNotRequestedOnce` — the day due has exercises with no active
 *   request, or several, so there is no one load to lift.
 */
type WorkoutDue = Data.TaggedEnum<{
  Planned: { readonly lifter: LiftingSession.Lifter }
  NoProgram: { readonly patient: LiftingSession.Patient }
  ExercisesNotRequestedOnce: {
    readonly patient: LiftingSession.Patient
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

/**
 * `patient`'s workout due, from the current program their record holds
 * (`None` when it holds none): the workout `PlannedWorkout.make` plans, or
 * why there is none to send.
 */
const make = (
  patient: LiftingSession.Patient,
  currentTraining: Option.Option<CurrentTraining>
): WorkoutDue =>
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
          Planned({ lifter: LiftingSession.lifterOf(patient, plannedWorkout) }),
      }),
  })

/** The lifters whose records plan a workout, in the order chosen. */
const plannedLiftersOf = (workoutsDue: readonly WorkoutDue[]): readonly LiftingSession.Lifter[] =>
  workoutsDue.filter($is('Planned')).map(({ lifter }) => lifter)

/**
 * Whether the chosen lifters' records plan different workouts
 * (`LiftingSession.isSameWorkout`): they lift one workout together, so no one
 * session holds them all.
 */
const areDueDifferentWorkouts = (workoutsDue: readonly WorkoutDue[]): boolean =>
  pipe(
    plannedLiftersOf(workoutsDue),
    Arr.matchLeft({
      onEmpty: () => false,
      onNonEmpty: (first, rest) =>
        rest.some((lifter) => !LiftingSession.isSameWorkout(first, lifter)),
    })
  )

/**
 * The sessions the chosen lifters' workouts can be sent as, the page offering
 * one send each: one session of them all when every record plans the same
 * workout; otherwise each planned lifter alone, in the order chosen. More
 * lifters than one session holds (`LiftingSession.MAX_LIFTERS`) are also
 * offered each alone.
 */
const sessionsOf = (workoutsDue: readonly WorkoutDue[]): readonly LiftingSession.Type[] => {
  const plannedLifters = plannedLiftersOf(workoutsDue)
  const everyLifterLiftsTogether =
    plannedLifters.length === workoutsDue.length &&
    plannedLifters.length <= LiftingSession.MAX_LIFTERS &&
    !areDueDifferentWorkouts(workoutsDue)
  return Arr.isNonEmptyReadonlyArray(plannedLifters) && everyLifterLiftsTogether
    ? [{ lifters: plannedLifters }]
    : plannedLifters.map((lifter) => ({ lifters: [lifter] }))
}

export { areDueDifferentWorkouts, make, sessionsOf }
export type { CurrentTraining, ExerciseNotRequestedOnce, WorkoutDue as Type }
