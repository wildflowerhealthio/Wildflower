import {
  ExerciseRequest,
  ExerciseSetObservation,
  SubmittedWorkout,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, Option, Record as EffectRecord } from 'effect'

import type { EnteredSetReps } from '../planned-workout/entered-set-reps.ts'

/** The sets of each exercise of a workout, by exercise id. */
type SetRepsByExerciseId = EffectRecord.ReadonlyRecord<string, EnteredSetReps>

/**
 * What the lifter has entered of a correction so far, beside the recorded
 * sets it was entered over.
 */
interface CorrectionEntry {
  /** The reps now entered for each set of each exercise. */
  readonly enteredSetRepsByExerciseId: SetRepsByExerciseId
  /** The sets the record held when each exercise was last seeded from it. */
  readonly recordedSetRepsByExerciseId: SetRepsByExerciseId
  /** A later read found sets recorded that are neither those seeded from nor those entered: changed elsewhere. */
  readonly recordedChangedElsewhere: boolean
}

const sameSetReps = Arr.getEquivalence(
  Option.getEquivalence<number>((left, right) => left === right)
)

/** Whether two exercises' sets would be written alike: the same reps in order, a set not done left out. */
const sameRepsEntered = (first: EnteredSetReps, later: EnteredSetReps): boolean =>
  sameSetReps(Arr.getSomes(first).map(Option.some), Arr.getSomes(later).map(Option.some))

/** The reps recorded for each set of an exercise, then a set not done for each one asked for past them. */
const recordedSetRepsOf = (submittedWorkoutExercise: SubmittedWorkout.Exercise): EnteredSetReps => {
  const recorded = submittedWorkoutExercise.exerciseSetObservations.map((exerciseSetObservation) =>
    Option.some(ExerciseSetObservation.repsOf(exerciseSetObservation))
  )
  // `Arr.replicate` never makes fewer than one, and there may be none past those recorded.
  const setsNotRecorded = Math.max(
    ExerciseRequest.setsOf(submittedWorkoutExercise.exerciseRequest) - recorded.length,
    0
  )
  return [...recorded, ...Array.from({ length: setsNotRecorded }, () => Option.none<number>())]
}

/** The sets the record holds of each exercise of the workout. */
const recordedSetRepsByExerciseIdOf = (
  submittedWorkout: SubmittedWorkout.Type
): SetRepsByExerciseId =>
  Object.fromEntries(
    submittedWorkout.submittedWorkoutExercises.map((submittedWorkoutExercise) => [
      SubmittedWorkout.exerciseIdOf(submittedWorkoutExercise),
      recordedSetRepsOf(submittedWorkoutExercise),
    ])
  )

/** A correction as it opens: every exercise on the sets recorded. */
const correctionEntryOpenedOn = (submittedWorkout: SubmittedWorkout.Type): CorrectionEntry => {
  const recordedSetRepsByExerciseId = recordedSetRepsByExerciseIdOf(submittedWorkout)
  return {
    enteredSetRepsByExerciseId: recordedSetRepsByExerciseId,
    recordedSetRepsByExerciseId,
    recordedChangedElsewhere: false,
  }
}

/** The sets of an exercise among `setRepsByExerciseId`; none when it has none. */
const setRepsAt = (setRepsByExerciseId: SetRepsByExerciseId, exerciseId: string): EnteredSetReps =>
  Option.getOrElse(EffectRecord.get(setRepsByExerciseId, exerciseId), () => [])

/**
 * The entry once a later read of the same workout is in: `correctionEntry`
 * itself while the record holds the sets it was seeded from.
 *
 * @remarks
 * Per exercise whose recorded sets differ from those seeded from: when they
 * are the reps entered, this correction is what changed them (a write whose
 * answer was lost), and nothing is said. Otherwise they were changed
 * elsewhere, which {@link CorrectionEntry.recordedChangedElsewhere} says: an
 * exercise the lifter has not touched is seeded again from the record, and
 * one they have keeps what they entered.
 */
const correctionEntryAfterRead = (
  correctionEntry: CorrectionEntry,
  submittedWorkout: SubmittedWorkout.Type
): CorrectionEntry => {
  const recordedNow = recordedSetRepsByExerciseIdOf(submittedWorkout)
  const changedExerciseIds = Object.keys(recordedNow).filter(
    (exerciseId) =>
      !sameSetReps(
        setRepsAt(recordedNow, exerciseId),
        setRepsAt(correctionEntry.recordedSetRepsByExerciseId, exerciseId)
      )
  )
  if (Arr.isEmptyArray(changedExerciseIds)) return correctionEntry
  const changedElsewhereExerciseIds = changedExerciseIds.filter(
    (exerciseId) =>
      !sameRepsEntered(
        setRepsAt(recordedNow, exerciseId),
        setRepsAt(correctionEntry.enteredSetRepsByExerciseId, exerciseId)
      )
  )
  const untouchedExerciseIds = changedElsewhereExerciseIds.filter((exerciseId) =>
    sameSetReps(
      setRepsAt(correctionEntry.enteredSetRepsByExerciseId, exerciseId),
      setRepsAt(correctionEntry.recordedSetRepsByExerciseId, exerciseId)
    )
  )
  return {
    enteredSetRepsByExerciseId: {
      ...correctionEntry.enteredSetRepsByExerciseId,
      ...Object.fromEntries(
        untouchedExerciseIds.map((exerciseId) => [exerciseId, setRepsAt(recordedNow, exerciseId)])
      ),
    },
    recordedSetRepsByExerciseId: recordedNow,
    recordedChangedElsewhere:
      correctionEntry.recordedChangedElsewhere || Arr.isNonEmptyArray(changedElsewhereExerciseIds),
  }
}

export { correctionEntryAfterRead, correctionEntryOpenedOn, sameSetReps, setRepsAt }
export type { CorrectionEntry }
