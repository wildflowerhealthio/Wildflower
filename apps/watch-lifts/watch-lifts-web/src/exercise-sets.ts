import type { FinishedWorkout, WorkoutSubmission } from '@wildflowerhealthio/watch-lifts-core-js'
import { Array as Arr, Option, pipe, Record as EffectRecord } from 'effect'

import { loadTextOf } from './load-text.ts'

/** One set as the page shows it. */
interface SetShown {
  readonly reps: number
  readonly isClean: boolean
}

/** One exercise a lifter was asked for in a finished workout, and the sets entered at it. */
interface ExerciseSets {
  readonly exerciseId: string
  readonly name: string
  /** The load it was planned at, as a person reads it: `45 lb`. */
  readonly loadText: string
  readonly repsAskedFor: number
  /** In the order performed; empty when none was entered. */
  readonly sets: ReadonlyArray<SetShown>
}

/**
 * The exercises of `waiting` its lifter was asked for, in the session's
 * order, with their sets: as `submission` has them, when there is one, else
 * as the watch sent them, every one clean.
 */
const exerciseSetsOf = (
  { session, finishedWorkout }: FinishedWorkout.Waiting,
  submission: Option.Option<WorkoutSubmission.Type>
): ReadonlyArray<ExerciseSets> =>
  session.exercises.flatMap(({ exerciseId, name, planned }, exerciseIndex) =>
    pipe(
      Option.fromNullable(planned[finishedWorkout.lifterIndex]),
      Option.map((plannedExercise) => ({
        exerciseId,
        name,
        loadText: loadTextOf({ value: plannedExercise.load, unit: session.unit }),
        repsAskedFor: plannedExercise.reps,
        sets: Option.match(submission, {
          onNone: () =>
            (finishedWorkout.setRepsByExerciseIndex[exerciseIndex] ?? []).map((reps) => ({
              reps,
              isClean: true,
            })),
          onSome: ({ setsByExerciseId }) =>
            pipe(
              EffectRecord.get(setsByExerciseId, exerciseId),
              Option.getOrElse(() => []),
              Arr.map(({ reps, isClean }) => ({ reps, isClean }))
            ),
        }),
      })),
      Option.toArray
    )
  )

/** Which of `sets` were not clean, counted from 1: `Set 4 not clean`, `Sets 2 and 4 not clean`. */
const notCleanTextOf = (sets: ReadonlyArray<SetShown>): Option.Option<string> => {
  const setNumbers = sets.flatMap(({ isClean }, setIndex) => (isClean ? [] : [setIndex + 1]))
  return pipe(
    Arr.last(setNumbers),
    Option.map((last) =>
      setNumbers.length === 1
        ? `Set ${last} not clean`
        : `Sets ${setNumbers.slice(0, -1).join(', ')} and ${last} not clean`
    )
  )
}

export { type ExerciseSets, exerciseSetsOf, notCleanTextOf, type SetShown }
