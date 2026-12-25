import {
  ExerciseConcept,
  ExerciseRequest,
  type ExerciseSetObservation,
  PlannedWorkout,
  StrongLifts5x5,
  type WorkoutProcedure,
} from '@wildflowerhealthio/strength-core'
import { made, SUBJECT } from '@wildflowerhealthio/strength-core/test-helpers'
import { Array as Arr, DateTime, FastCheck as fc } from 'effect'

import * as Session from './session.ts'
import type * as WorkoutDue from './workout-due.ts'

/**
 * Lifters for this package's tests: generated planned lifters, and training
 * records built through `strength-core`'s own `make`s and
 * `PlannedWorkout.submit`, as Strength writes them. Every resource names
 * `strength-core`'s test `SUBJECT`: nothing here reads whose a resource is.
 */

/** Ruth and Chloe, the two lifters on one bar. */
const RUTH: WorkoutDue.Patient = {
  patientId: 'ruth',
  displayName: 'Ruth Ito',
  watchNames: ['Ruth', 'R Ito', 'Ruth Ito'],
}
const CHLOE: WorkoutDue.Patient = {
  patientId: 'chloe',
  displayName: 'Chloe Ito',
  watchNames: ['Chloe', 'C Ito', 'Chloe Ito'],
}

/** What a lifter's record holds of their current program. */
type CurrentTraining = WorkoutDue.CurrentTraining

/**
 * `patient`'s record just after starting StrongLifts 5×5 at its starting
 * loads: the program, under the lifter's own `PlanDefinition`, and an active
 * request per exercise, `sr-<patient id>-<exercise id>`.
 */
const startedStrongLifts = (patient: WorkoutDue.Patient): CurrentTraining => {
  const trainingPlanDefinition = StrongLifts5x5.trainingPlanDefinition(`pd-${patient.patientId}`)
  return {
    trainingPlanDefinition,
    exerciseRequests: made(
      ExerciseRequest.makeForEachExercise({
        subject: SUBJECT,
        trainingPlanDefinition,
        startingLoads: StrongLifts5x5.STARTING_LOADS,
        mintServiceRequestId: (exerciseId) => `sr-${patient.patientId}-${exerciseId}`,
        authoredOn: DateTime.unsafeMake('2026-09-01T09:00:00Z'),
      })
    ),
    workoutProcedures: [],
    exerciseSetObservations: [],
  }
}

/**
 * `currentTraining` after the lifter performs the workout due with no set
 * entered: the day is completed and every request holds, so the next day of
 * the cycle is due at the same loads.
 */
const afterWorkoutDue = (
  patient: WorkoutDue.Patient,
  currentTraining: CurrentTraining
): CurrentTraining => {
  const index = currentTraining.workoutProcedures.length
  const start = DateTime.unsafeMake(Date.UTC(2026, 8, 2 + index, 17, 30))
  const submitted = made(
    PlannedWorkout.submit({
      plannedWorkout: made(PlannedWorkout.make(currentTraining)),
      subject: SUBJECT,
      start,
      end: DateTime.addDuration(start, '1 hour'),
      setRepsByExerciseId: {},
      mintId: (idToMint) => `${idToMint.resourceType}-${patient.patientId}-${index}`,
    })
  )
  const workoutProcedures: readonly WorkoutProcedure.Type[] = [
    ...currentTraining.workoutProcedures,
    submitted.workoutProcedure,
  ]
  const exerciseSetObservations: readonly ExerciseSetObservation.Type[] = [
    ...currentTraining.exerciseSetObservations,
    ...submitted.exerciseSetObservations,
  ]
  return { ...currentTraining, workoutProcedures, exerciseSetObservations }
}

/** `currentTraining` with the lifter's active request at `exerciseId` gone. */
const withoutRequestAt = (
  currentTraining: CurrentTraining,
  exerciseId: string
): CurrentTraining => ({
  ...currentTraining,
  exerciseRequests: currentTraining.exerciseRequests.filter(
    (exerciseRequest) =>
      ExerciseConcept.idOf(ExerciseRequest.exerciseOf(exerciseRequest)) !== exerciseId
  ),
})

/** The exercises generated lifters draw their days from: as many as one session holds. */
const EXERCISE_IDS = ['squat', 'bench-press', 'barbell-row', 'overhead-press', 'deadlift', 'curl']

/** An id as a FHIR server mints one. */
const idArb: fc.Arbitrary<string> = fc.uuid()

/** One exercise of a planned workout the watch can take, in `unit`. */
const plannedExerciseArb = (
  exerciseId: string,
  unit: Session.LoadUnit
): fc.Arbitrary<Session.ExerciseOfPlannedWorkoutOfRecord> =>
  fc.record({
    exerciseId: fc.constant(exerciseId),
    name: fc.constant(`Name of ${exerciseId}`),
    load: fc.record({
      value: fc.nat({ max: 2 * Session.MAX_LOAD }).map((halves) => halves / 2),
      unit: fc.constant(unit),
    }),
    sets: fc.integer({ min: 1, max: Session.MAX_SETS }),
    reps: fc.integer({ min: 1, max: Session.MAX_REPS }),
    exerciseRequestId: idArb,
  })

/** A lifter whose record plans a day of one to six of {@link EXERCISE_IDS}, in any order, in `unit`. */
const plannedLifterArb = (
  patient: WorkoutDue.Patient,
  unit: Session.LoadUnit
): fc.Arbitrary<WorkoutDue.PlannedLifter> =>
  fc
    .shuffledSubarray(EXERCISE_IDS, { minLength: 1 })
    .chain((exerciseIds) =>
      fc.tuple(...exerciseIds.map((exerciseId) => plannedExerciseArb(exerciseId, unit)))
    )
    .map((plannedExercises) => ({
      patient,
      programTitle: 'StrongLifts 5×5',
      dayLabel: 'A',
      plannedExercises,
    }))

/** Ruth alone, or Ruth and Chloe, each with a day the watch can take, all in one unit. */
const plannedLiftersArb: fc.Arbitrary<Arr.NonEmptyReadonlyArray<WorkoutDue.PlannedLifter>> = fc
  .constantFrom<Session.LoadUnit>('[lb_av]', 'kg')
  .chain((unit) =>
    fc.tuple(
      plannedLifterArb(RUTH, unit),
      fc.option(plannedLifterArb(CHLOE, unit), { nil: undefined })
    )
  )
  .map(([first, second]) => (second === undefined ? Arr.of(first) : Arr.make(first, second)))

/** A person under any names at all, the watch's choices included. */
const patientArb: fc.Arbitrary<WorkoutDue.Patient> = fc.record({
  patientId: idArb,
  displayName: fc.string({ unit: 'grapheme' }),
  watchNames: fc
    .tuple(
      fc.string({ unit: 'grapheme' }),
      fc.array(fc.string({ unit: 'grapheme' }), { maxLength: 2 })
    )
    .map(([best, others]) => Arr.make(best, ...others)),
})

/** Two lifters under any names at all, often the very same ones. */
const twoLiftersOfAnyNamesArb: fc.Arbitrary<Arr.NonEmptyReadonlyArray<WorkoutDue.PlannedLifter>> =
  fc
    .tuple(patientArb, patientArb, fc.boolean())
    .chain(([first, second, sameNames]) =>
      fc.tuple(
        plannedLifterArb(first, 'kg'),
        plannedLifterArb(sameNames ? { ...second, watchNames: first.watchNames } : second, 'kg')
      )
    )
    .map(([first, second]) => Arr.make(first, second))

export {
  afterWorkoutDue,
  CHLOE,
  plannedLiftersArb,
  RUTH,
  startedStrongLifts,
  twoLiftersOfAnyNamesArb,
  withoutRequestAt,
}
export type { CurrentTraining }
