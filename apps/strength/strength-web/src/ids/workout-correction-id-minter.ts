import { ExerciseRequest, SubmittedWorkout } from '@wildflowerhealthio/strength-core'

import { exerciseSetObservationIdOf } from './exercise-set-observation-id.ts'
import { mintResourceId } from './mint-resource-id.ts'

/**
 * The `mintId` for one correction of `submittedWorkout`, for what the
 * workout did not write: the `Observation` id of a set past those it
 * recorded, made from the workout's `Procedure` id as
 * {@link exerciseSetObservationIdOf} makes one, so it sorts after the sets
 * recorded and a set entered again takes the id it was withdrawn under; and
 * the next `ServiceRequest` id of an exercise the workout held, minted the
 * first time it is asked for and remembered, so a retry names the same one.
 */
const workoutCorrectionIdMinter = (
  submittedWorkout: SubmittedWorkout.Type
): ((idToMint: SubmittedWorkout.IdToMint) => string) => {
  const setsByExerciseId = new Map(
    submittedWorkout.submittedWorkoutExercises.map((submittedWorkoutExercise) => [
      SubmittedWorkout.exerciseIdOf(submittedWorkoutExercise),
      ExerciseRequest.setsOf(submittedWorkoutExercise.exerciseRequest),
    ])
  )
  const nextServiceRequestIds = new Map<string, string>()
  return (idToMint) => {
    if (idToMint.resourceType === 'Observation') {
      return exerciseSetObservationIdOf({
        procedureId: submittedWorkout.workoutProcedure.id,
        exerciseId: idToMint.exerciseId,
        setIndex: idToMint.setIndex,
        sets: setsByExerciseId.get(idToMint.exerciseId) ?? idToMint.setIndex + 1,
      })
    }
    const nextServiceRequestId = nextServiceRequestIds.get(idToMint.exerciseId) ?? mintResourceId()
    nextServiceRequestIds.set(idToMint.exerciseId, nextServiceRequestId)
    return nextServiceRequestId
  }
}

export { workoutCorrectionIdMinter }
