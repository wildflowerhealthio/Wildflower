import {
  ExerciseRequest,
  PlannedWorkout,
  SubmittedWorkout,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, Equivalence, Option, pipe, Record as EffectRecord } from 'effect'

import type { EnteredSet } from '../planned-workout/entered-sets.ts'

/**
 * One set of an exercise as the correction has it: the reps now entered and
 * whether it was clean, and beside them its span as the record held it when
 * the exercise was seeded.
 */
interface CorrectionSet {
  /** `None` for a set not done. */
  readonly reps: Option.Option<number>
  /**
   * The recorded set's own, until the lifter marks it otherwise; a set the
   * record holds none of, one the correction adds, and one marked not done
   * are clean. Unlike the span, the mark does not stay through "Not done":
   * the span is when the set was done, which entering it again does not
   * change, while the mark is the lifter's word on reps they enter afresh
   * (`enteredSetWithReps`).
   */
  readonly isClean: PlannedWorkout.PerformedSet['isClean']
  /**
   * The recorded set's own; `None` when the record holds none of it, or the
   * set is one the correction adds. It stays while the set is marked not done,
   * so entering its reps again puts the same set back.
   */
  readonly span: PlannedWorkout.PerformedSet['span']
}

/** The set as the set buttons and reps row show it; `None` for one not done. */
const enteredSetOf = ({ reps, isClean }: CorrectionSet): Option.Option<EnteredSet> =>
  Option.map(reps, (setReps) => ({ reps: setReps, isClean }))

/** `correctionSet` holding `enteredSet` (`None`: not done, and so clean), its span as it was. */
const withEnteredSet = (
  correctionSet: CorrectionSet,
  enteredSet: Option.Option<EnteredSet>
): CorrectionSet => ({
  ...correctionSet,
  reps: Option.map(enteredSet, ({ reps }) => reps),
  isClean: Option.match(enteredSet, { onNone: () => true, onSome: ({ isClean }) => isClean }),
})

/** The sets of each exercise of a workout, by exercise id, in set order. */
type CorrectionSetsByExerciseId = EffectRecord.ReadonlyRecord<string, readonly CorrectionSet[]>

/**
 * What the lifter has entered of a correction so far, beside the recorded
 * sets it was entered over.
 */
interface CorrectionEntry {
  /** The sets as now entered at each exercise. */
  readonly enteredSetsByExerciseId: CorrectionSetsByExerciseId
  /** The sets the record held when each exercise was last seeded from it. */
  readonly recordedSetsByExerciseId: CorrectionSetsByExerciseId
  /** A later read found sets recorded that are neither those seeded from nor those entered: changed elsewhere. */
  readonly recordedChangedElsewhere: boolean
}

/** The set as `SubmittedWorkout.correct` takes it; `None` for one not done. */
const performedSetOf = ({
  reps,
  isClean,
  span,
}: CorrectionSet): Option.Option<PlannedWorkout.PerformedSet> =>
  Option.map(reps, (setReps) => ({ reps: setReps, isClean, span }))

/** The sets done, in order, as `SubmittedWorkout.correct` takes them. */
const performedSetsOf = (
  correctionSets: readonly CorrectionSet[]
): readonly PlannedWorkout.PerformedSet[] => Arr.filterMap(correctionSets, performedSetOf)

/** Whether two exercises' sets are the same place by place, whichever set each one not done was. */
const sameSets: Equivalence.Equivalence<readonly CorrectionSet[]> = Arr.getEquivalence(
  Equivalence.mapInput(
    Option.getEquivalence(PlannedWorkout.performedSetEquivalence),
    performedSetOf
  )
)

/** Whether two exercises' sets would be written alike: the same sets done, in order. */
const samePerformedSets: Equivalence.Equivalence<readonly CorrectionSet[]> = Equivalence.mapInput(
  PlannedWorkout.performedSetsEquivalence,
  performedSetsOf
)

/** The sets the record holds of each exercise of the workout, then a set not done for each one asked for past them. */
const recordedSetsByExerciseIdOf = (
  submittedWorkout: SubmittedWorkout.Type
): CorrectionSetsByExerciseId => {
  const performedSetsByExerciseId = SubmittedWorkout.performedSetsByExerciseIdOf(submittedWorkout)
  return Object.fromEntries(
    submittedWorkout.submittedWorkoutExercises.map((submittedWorkoutExercise) => {
      const exerciseId = SubmittedWorkout.exerciseIdOf(submittedWorkoutExercise)
      const recorded = pipe(
        Option.getOrElse(EffectRecord.get(performedSetsByExerciseId, exerciseId), () => []),
        Arr.map(({ reps, isClean, span }): CorrectionSet => ({
          reps: Option.some(reps),
          isClean,
          span,
        }))
      )
      // `Arr.replicate` never makes fewer than one, and there may be none past those recorded.
      const setsNotRecorded = Math.max(
        ExerciseRequest.setsOf(submittedWorkoutExercise.exerciseRequest) - recorded.length,
        0
      )
      return [
        exerciseId,
        [
          ...recorded,
          ...Array.from({ length: setsNotRecorded }, (): CorrectionSet => ({
            reps: Option.none(),
            isClean: true,
            span: Option.none(),
          })),
        ],
      ]
    })
  )
}

/** A correction as it opens: every exercise on the sets recorded. */
const correctionEntryOpenedOn = (submittedWorkout: SubmittedWorkout.Type): CorrectionEntry => {
  const recordedSetsByExerciseId = recordedSetsByExerciseIdOf(submittedWorkout)
  return {
    enteredSetsByExerciseId: recordedSetsByExerciseId,
    recordedSetsByExerciseId,
    recordedChangedElsewhere: false,
  }
}

/** The sets of an exercise among `setsByExerciseId`; none when it has none. */
const setsAt = (
  setsByExerciseId: CorrectionSetsByExerciseId,
  exerciseId: string
): readonly CorrectionSet[] =>
  Option.getOrElse(EffectRecord.get(setsByExerciseId, exerciseId), () => [])

/**
 * The entry once a later read of the same workout is in: `correctionEntry`
 * itself while the record holds the sets it was seeded from.
 *
 * @remarks
 * Per exercise whose recorded sets differ from those seeded from: when they
 * are the sets entered, this correction is what changed them (a write whose
 * answer was lost), and nothing is said. Otherwise they were changed
 * elsewhere, which {@link CorrectionEntry.recordedChangedElsewhere} says: an
 * exercise the lifter has not touched is seeded again from the record, and
 * one they have keeps what they entered.
 */
const correctionEntryAfterRead = (
  correctionEntry: CorrectionEntry,
  submittedWorkout: SubmittedWorkout.Type
): CorrectionEntry => {
  const recordedNow = recordedSetsByExerciseIdOf(submittedWorkout)
  const changedExerciseIds = Object.keys(recordedNow).filter(
    (exerciseId) =>
      !sameSets(
        setsAt(recordedNow, exerciseId),
        setsAt(correctionEntry.recordedSetsByExerciseId, exerciseId)
      )
  )
  if (Arr.isEmptyArray(changedExerciseIds)) return correctionEntry
  const changedElsewhereExerciseIds = changedExerciseIds.filter(
    (exerciseId) =>
      !samePerformedSets(
        setsAt(recordedNow, exerciseId),
        setsAt(correctionEntry.enteredSetsByExerciseId, exerciseId)
      )
  )
  const untouchedExerciseIds = changedElsewhereExerciseIds.filter((exerciseId) =>
    sameSets(
      setsAt(correctionEntry.enteredSetsByExerciseId, exerciseId),
      setsAt(correctionEntry.recordedSetsByExerciseId, exerciseId)
    )
  )
  return {
    enteredSetsByExerciseId: {
      ...correctionEntry.enteredSetsByExerciseId,
      ...Object.fromEntries(
        untouchedExerciseIds.map((exerciseId) => [exerciseId, setsAt(recordedNow, exerciseId)])
      ),
    },
    recordedSetsByExerciseId: recordedNow,
    recordedChangedElsewhere:
      correctionEntry.recordedChangedElsewhere || Arr.isNonEmptyArray(changedElsewhereExerciseIds),
  }
}

export {
  correctionEntryAfterRead,
  correctionEntryOpenedOn,
  enteredSetOf,
  performedSetsOf,
  sameSets,
  setsAt,
  withEnteredSet,
}
export type { CorrectionEntry, CorrectionSet, CorrectionSetsByExerciseId }
