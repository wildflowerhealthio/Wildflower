import { describe, it } from 'vite-plus/test'

/**
 * MODEL SKETCH for #1909: the invariants `submitted-workout.sketch.ts`'s
 * operations are to keep, as property test titles. Each generates a lifter's
 * record workout by workout through `PlannedWorkout.submit`, as the other
 * property tests here do.
 */

describe('SubmittedWorkout.latest', () => {
  it.todo('should be None for a record with no completed workout')
  it.todo(
    'should read back, for any workout just submitted, the Procedure, the sets and each progression PlannedWorkout.submit returned'
  )
})

describe('SubmittedWorkout.remove', () => {
  it.todo(
    'should leave a record that plans the same workout as before the workout was submitted: the same day, requests, attempts and failure counts'
  )
  it.todo('should leave nothing of the workout that decodes as a live lifting resource')
  it.todo('should write only resources the workout wrote, each under its own id, and mint none')
  it.todo('should return the same resources when run again over the record it leaves in memory')
  it.todo(
    'should refuse with WorkoutStartedSinceSubmitted once another workout has started, completed or in progress'
  )
  it.todo(
    'should refuse with ExerciseChangedSinceSubmitted, naming every exercise, once the program or a lift’s weight has changed since'
  )
})

describe('SubmittedWorkout.correct', () => {
  it.todo('should return every resource as the record holds it when the reps are the ones recorded')
  it.todo(
    'should leave the record PlannedWorkout.submit would have left had the corrected reps been submitted first: the same decisions, loads and next workout planned'
  )
  it.todo(
    'should keep the id of the Procedure, of every set still entered and of every request still issued'
  )
  it.todo('should withdraw each set no longer entered and each next request no longer issued')
  it.todo(
    'should equal remove then PlannedWorkout.submit under the same ids, one final state per resource id'
  )
  it.todo(
    'should undo itself: correcting back to the first reps leaves the first decisions and loads'
  )
  it.todo('should refuse as remove refuses')
})

describe('writing a removal or a correction', () => {
  it.todo(
    'should end in the same record when any prefix of the entries landed and the same write is sent again'
  )
  it.todo(
    'should never be planned from a record holding only part of it (the transaction lands whole or not at all)'
  )
})
