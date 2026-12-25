import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  ExerciseSetObservation,
  PlannedWorkout,
  StrongLifts5x5,
  SubmittedWorkout,
} from '@wildflowerhealthio/strength-core'
import {
  made,
  someOrFail,
  startedLifterRecord,
  SUBJECT,
} from '@wildflowerhealthio/strength-core/test-helpers'
import { DateTime, FastCheck as fc } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { FHIR_ID } from './ids.test-helpers.ts'
import { workoutCorrectionIdMinter } from './workout-correction-id-minter.ts'
import { workoutIdMinter } from './workout-id-minter.ts'

describe('workoutCorrectionIdMinter', () => {
  const lifterRecord = startedLifterRecord({
    trainingPlanDefinition: StrongLifts5x5.trainingPlanDefinition('pd-1'),
    startingLoads: StrongLifts5x5.STARTING_LOADS,
  })
  const plannedWorkout = made(PlannedWorkout.make(lifterRecord))
  const start = DateTime.unsafeMake('2026-09-21T17:30:00Z')
  /** StrongLifts 5×5's first workout as the app submits it, two squat sets entered, read back. */
  const submitted = made(
    PlannedWorkout.submit({
      plannedWorkout,
      subject: SUBJECT,
      start,
      end: DateTime.addDuration(start, '1 hour'),
      setRepsByExerciseId: { squat: [5, 5] },
      mintId: workoutIdMinter(plannedWorkout),
    })
  )
  const submittedWorkout = someOrFail(
    SubmittedWorkout.latest({
      ...lifterRecord,
      workoutProcedures: [submitted.workoutProcedure],
      exerciseSetObservations: submitted.exerciseSetObservations,
    })
  )
  const exerciseIdArb = fc.constantFrom(
    ...submittedWorkout.submittedWorkoutExercises.map(SubmittedWorkout.exerciseIdOf)
  )

  it('should name a set past those recorded so that it sorts after them', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 9 }), (setIndex) => {
        const mintId = workoutCorrectionIdMinter(submittedWorkout)

        const addedSetId = mintId({ resourceType: 'Observation', exerciseId: 'squat', setIndex })

        expect(addedSetId).toMatch(FHIR_ID)
        const recordedSetIds = submitted.exerciseSetObservations.map(({ id }) => id)
        expect([...recordedSetIds, addedSetId].toSorted()).toEqual([...recordedSetIds, addedSetId])
      }),
      { numRuns: numRunsFor({ base: 20 }) }
    )
  })

  it('should name a recorded set as the workout’s own minter named it', () => {
    const mintId = workoutCorrectionIdMinter(submittedWorkout)

    expect(
      [0, 1].map((setIndex) =>
        mintId({ resourceType: 'Observation', exerciseId: 'squat', setIndex })
      )
    ).toEqual(
      ExerciseSetObservation.sortByStart(submitted.exerciseSetObservations).map(({ id }) => id)
    )
  })

  it('should name each exercise’s next request once, the same on a retry, and apart from the others', () => {
    fc.assert(
      fc.property(fc.array(exerciseIdArb, { minLength: 1, maxLength: 6 }), (exerciseIds) => {
        const mintId = workoutCorrectionIdMinter(submittedWorkout)
        const idsToMint = exerciseIds.map((exerciseId): SubmittedWorkout.IdToMint => ({
          resourceType: 'ServiceRequest',
          exerciseId,
        }))

        const firstIds = idsToMint.map(mintId)

        expect(idsToMint.map(mintId)).toEqual(firstIds)
        expect(new Set(firstIds).size).toBe(new Set(exerciseIds).size)
        for (const id of firstIds) expect(id).toMatch(FHIR_ID)
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})
