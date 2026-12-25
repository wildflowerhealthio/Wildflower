import {
  ExerciseConcept,
  ExerciseRequest,
  SubmittedWorkout,
} from '@wildflowerhealthio/strength-core'
import { Match } from 'effect'

/** Why the latest workout can no longer be corrected or removed, as the lifter reads it. */
const unchangeableReasonOf = (
  submittedWorkout: SubmittedWorkout.Type,
  refusal:
    | SubmittedWorkout.WorkoutStartedSinceSubmitted
    | SubmittedWorkout.ExerciseChangedSinceSubmitted
): string =>
  Match.value(refusal).pipe(
    Match.tag(
      'WorkoutStartedSinceSubmitted',
      () => 'A later workout has started, so this one can no longer be corrected or removed.'
    ),
    Match.tag('ExerciseChangedSinceSubmitted', ({ exercises }) => {
      const changedExerciseIds = new Set(exercises.map(({ exerciseId }) => exerciseId))
      const changedExerciseNames = submittedWorkout.submittedWorkoutExercises
        .filter((submittedWorkoutExercise) =>
          changedExerciseIds.has(SubmittedWorkout.exerciseIdOf(submittedWorkoutExercise))
        )
        .map(({ exerciseRequest }) =>
          ExerciseConcept.nameOf(ExerciseRequest.exerciseOf(exerciseRequest))
        )
      return `${new Intl.ListFormat('en-US', { type: 'conjunction' }).format(changedExerciseNames)} changed after this workout (the program or a weight), so it can no longer be corrected or removed.`
    }),
    Match.exhaustive
  )

export { unchangeableReasonOf }
