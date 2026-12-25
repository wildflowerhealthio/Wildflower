import type { WorkoutWrite } from './write-waiting-workouts.ts'

/** Whether the workout is on the lifter's record, by this visit's write or an earlier one's. */
const isOnRecord = (workoutWrite: WorkoutWrite): boolean =>
  workoutWrite._tag === 'Written' || workoutWrite._tag === 'AlreadyWritten'

export { isOnRecord }
