import {
  ExerciseRequest,
  type ExerciseSetObservation,
  PlannedWorkout,
  StrongLifts5x5,
  TrainingPlanDefinition,
  type WorkoutProcedure,
} from '@wildflowerhealthio/strength-core'
import { AUTHORED_ON, made, SUBJECT } from '@wildflowerhealthio/strength-core/test-helpers'
import { Array as Arr, DateTime } from 'effect'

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
}

/** When the `index`th workout starts: 17:30 UTC, a day apart from Monday 21 September 2026. */
const workoutStartAt = (index: number): DateTime.Utc =>
  DateTime.unsafeMake(Date.UTC(2026, 8, 21, 17, 30) + index * 86_400_000)

/** When the `index`th workout ends: an hour after it starts. */
const workoutEndAt = (index: number): DateTime.Utc =>
  DateTime.addDuration(workoutStartAt(index), '1 hour')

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
})

/** The workout due next for the lifter. */
const plannedWorkoutOf = (lifterRecord: LifterRecord): PlannedWorkout.Type =>
  made(PlannedWorkout.make(lifterRecord))

/**
 * The workout due next submitted with `setRepsByExerciseId`, as the
 * `workoutProcedures.length`th workout ({@link workoutStartAt} to
 * {@link workoutEndAt}), every id minted from that index.
 */
const submittedOf = ({
  lifterRecord,
  setRepsByExerciseId,
}: {
  readonly lifterRecord: LifterRecord
  readonly setRepsByExerciseId: PlannedWorkout.SetRepsByExerciseId
}): PlannedWorkout.Submitted => {
  const index = lifterRecord.workoutProcedures.length
  return made(
    PlannedWorkout.submit({
      plannedWorkout: plannedWorkoutOf(lifterRecord),
      subject: SUBJECT,
      start: workoutStartAt(index),
      end: workoutEndAt(index),
      setRepsByExerciseId,
      mintId: (idToMint) => {
        if (idToMint.resourceType === 'Procedure') return `workout-${index}`
        if (idToMint.resourceType === 'Observation')
          return `set-${index}-${idToMint.exerciseId}-${idToMint.setIndex}`
        return `sr-${index}-${idToMint.exerciseId}`
      },
    })
  )
}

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
  }
}

/** The lifter's record once the workout due is submitted with `setRepsByExerciseId` and written. */
const afterWorkout = ({
  lifterRecord,
  setRepsByExerciseId,
}: {
  readonly lifterRecord: LifterRecord
  readonly setRepsByExerciseId: PlannedWorkout.SetRepsByExerciseId
}): LifterRecord =>
  withSubmitted({
    lifterRecord,
    submitted: submittedOf({ lifterRecord, setRepsByExerciseId }),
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
  afterTrainingPlanDefinitionChange,
  afterWorkout,
  plannedWorkoutOf,
  squatInKilograms,
  startedLifterRecord,
  submittedOf,
  withSubmitted,
  workoutEndAt,
  workoutStartAt,
}
export type { LifterRecord }
