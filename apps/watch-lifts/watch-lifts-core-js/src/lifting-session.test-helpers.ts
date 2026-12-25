import {
  ExerciseConcept,
  ExerciseRequest,
  type ExerciseSetObservation,
  PlannedWorkout,
  StrongLifts5x5,
  type WorkoutProcedure,
} from '@wildflowerhealthio/strength-core'
import { made, SUBJECT } from '@wildflowerhealthio/strength-core/test-helpers'
import { DateTime, FastCheck as fc } from 'effect'

import type * as LiftingSession from './lifting-session.ts'
import type * as WorkoutDue from './workout-due.ts'

/**
 * Lifters for this package's tests: generated sessions, and training records
 * built through `strength-core`'s own `make`s and `PlannedWorkout.submit`, as
 * Strength writes them. Every resource names `strength-core`'s test `SUBJECT`:
 * nothing here reads whose a resource is.
 */

/** A non-empty string a JSON round trip keeps as it is. */
const textArb: fc.Arbitrary<string> = fc.string({ minLength: 1, maxLength: 12 })

/** A load in quarter units from 0, which JSON keeps exactly. */
const loadArb: fc.Arbitrary<LiftingSession.Exercise['load']> = fc.record({
  value: fc.integer({ min: 0, max: 4000 }).map((quarters) => quarters / 4),
  unit: fc.constantFrom('[lb_av]' as const, 'kg' as const),
})

const exerciseArb: fc.Arbitrary<LiftingSession.Exercise> = fc.record({
  exerciseId: textArb,
  name: textArb,
  load: loadArb,
  sets: fc.integer({ min: 1, max: 10 }),
  reps: fc.integer({ min: 1, max: 30 }),
  serviceRequestId: textArb,
  consecutiveFailures: fc.integer({ min: 0, max: 5 }),
})

const lifterArb: fc.Arbitrary<LiftingSession.Lifter> = fc.record({
  patientId: textArb,
  displayName: textArb,
  trainingPlanDefinitionUrl: textArb,
  dayLabel: textArb,
  exercises: fc.array(exerciseArb, { minLength: 1, maxLength: 4 }),
})

/** A session of one or two lifters. */
const sessionArb: fc.Arbitrary<LiftingSession.Type> = fc
  .tuple(lifterArb, fc.option(lifterArb, { nil: undefined }))
  .map(([first, second]) => ({ lifters: second === undefined ? [first] : [first, second] }))

/** Ruth and Chloe, the two lifters on one bar. */
const RUTH: LiftingSession.Patient = { patientId: 'ruth', displayName: 'Ruth' }
const CHLOE: LiftingSession.Patient = { patientId: 'chloe', displayName: 'Chloe' }

/** What a lifter's record holds of their current program. */
type CurrentTraining = WorkoutDue.CurrentTraining

/**
 * `patient`'s record just after starting StrongLifts 5×5 at its starting
 * loads: the program, under the lifter's own `PlanDefinition`, and an active
 * request per exercise, `sr-<patient id>-<exercise id>`.
 */
const startedStrongLifts = (patient: LiftingSession.Patient): CurrentTraining => {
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
  patient: LiftingSession.Patient,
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

export { afterWorkoutDue, CHLOE, RUTH, sessionArb, startedStrongLifts, withoutRequestAt }
export type { CurrentTraining }
