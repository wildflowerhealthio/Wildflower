import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import {
  ExerciseRequest,
  ExerciseSetObservation,
  PlannedWorkout,
  SubmittedWorkout,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, Either, Option, pipe, Record as EffectRecord } from 'effect'
import type { JSX, SubmitEvent } from 'react'
import { useId, useState } from 'react'

import type { EnteredSetReps } from '../planned-workout/entered-set-reps.ts'
import { PlannedWorkoutExercise } from '../planned-workout/planned-workout-exercise.tsx'
import { ExerciseRequestProgressList } from '../submitted-workout/exercise-request-progress-list.tsx'
import { unchangeableReasonOf } from '../workout-history/unchangeable-reason.ts'
import { workoutTitleOf } from '../workout-title.ts'
import styles from './workout-correction-form.module.css'

interface WorkoutCorrectionFormProps {
  /** The latest workout, with everything submitting it wrote. */
  readonly submittedWorkout: SubmittedWorkout.Type
  /**
   * The correction the reps entered make: `SubmittedWorkout.correct` over
   * `submittedWorkout`, with the ids the caller mints, or its refusal.
   * Called while rendering, to show what each decision becomes.
   */
  readonly correct: (
    setRepsByExerciseId: PlannedWorkout.SetRepsByExerciseId
  ) => Either.Either<SubmittedWorkout.Corrected, unknown>
  /** Called on "Save" with the correction shown. */
  readonly saveCorrection: (corrected: SubmittedWorkout.Corrected) => void
  /** Called on "Cancel": the workout stays as recorded. */
  readonly cancelCorrection: () => void
  /** The correction is being written: every control is disabled until it settles. */
  readonly pending?: boolean
  /**
   * The sets entered are fixed: a write of them got no answer, so they may
   * already be saved and its retry writes them again. The set buttons are
   * disabled, a line above them says why, and "Save" stays enabled.
   */
  readonly setsFixed?: boolean
  /** Why the last write failed, shown in an `ErrorBanner`; `null` or absent when it didn't. */
  readonly error?: unknown
}

/**
 * A refusal of the correction as the lifter reads it: one of
 * `SubmittedWorkout`'s, that the workout can no longer be changed, in the
 * history's words for it; any other as it is.
 */
const refusalAsReadOf = (submittedWorkout: SubmittedWorkout.Type, refusal: unknown): unknown =>
  refusal instanceof SubmittedWorkout.WorkoutStartedSinceSubmitted ||
  refusal instanceof SubmittedWorkout.ExerciseChangedSinceSubmitted
    ? new Error(unchangeableReasonOf(submittedWorkout, refusal))
    : refusal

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

/** The reps entered at each exercise as `SubmittedWorkout.correct` takes them: a set not done is left out, and an exercise with none is absent. */
const setRepsByExerciseIdOf = (
  enteredSetRepsByExerciseId: EffectRecord.ReadonlyRecord<string, EnteredSetReps>
): PlannedWorkout.SetRepsByExerciseId =>
  pipe(
    enteredSetRepsByExerciseId,
    EffectRecord.map((enteredSetReps) => Arr.getSomes(enteredSetReps)),
    EffectRecord.filter(Arr.isNonEmptyReadonlyArray)
  )

/**
 * `WorkoutCorrectionView`'s body for one submitted workout: its heading, an
 * exercise card per exercise opened on the reps recorded, what each decision
 * becomes, and the save and cancel actions.
 */
const WorkoutCorrectionForm = ({
  submittedWorkout,
  correct,
  saveCorrection,
  cancelCorrection,
  pending = false,
  setsFixed = false,
  error,
}: WorkoutCorrectionFormProps): JSX.Element => {
  const headingId = useId()
  const decisionsHeadingId = useId()
  const [enteredSetRepsByExerciseId, setEnteredSetRepsByExerciseId] = useState(
    (): EffectRecord.ReadonlyRecord<string, EnteredSetReps> =>
      Object.fromEntries(
        submittedWorkout.submittedWorkoutExercises.map((submittedWorkoutExercise) => [
          SubmittedWorkout.exerciseIdOf(submittedWorkoutExercise),
          recordedSetRepsOf(submittedWorkoutExercise),
        ])
      )
  )
  /** The one set whose reps choices are open, if any: opening another's closes them. */
  const [openSetChoices, setOpenSetChoices] = useState<
    Option.Option<{ readonly exerciseId: string; readonly setIndex: number }>
  >(Option.none())

  const enteredSetRepsAt = (exerciseId: string): EnteredSetReps =>
    Option.getOrElse(EffectRecord.get(enteredSetRepsByExerciseId, exerciseId), () => [])
  const setRepsByExerciseId = setRepsByExerciseIdOf(enteredSetRepsByExerciseId)
  const anySetEntered = !EffectRecord.isEmptyReadonlyRecord(setRepsByExerciseId)
  const repsAreAsRecorded = submittedWorkout.submittedWorkoutExercises.every(
    (submittedWorkoutExercise) =>
      Arr.getEquivalence(Option.getEquivalence<number>((left, right) => left === right))(
        enteredSetRepsAt(SubmittedWorkout.exerciseIdOf(submittedWorkoutExercise)),
        recordedSetRepsOf(submittedWorkoutExercise)
      )
  )
  const corrected = correct(setRepsByExerciseId)
  const decisionBefore = (serviceRequestId: string): Option.Option<ExerciseRequest.Decision> =>
    pipe(
      Arr.findFirst(
        submittedWorkout.submittedWorkoutExercises,
        ({ exerciseRequest }) => exerciseRequest.id === serviceRequestId
      ),
      Option.map(SubmittedWorkout.decisionOf)
    )

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault()
    Either.map(corrected, saveCorrection)
  }

  return (
    <form
      className={styles['workout-correction-form']}
      aria-labelledby={headingId}
      noValidate
      onSubmit={submit}
    >
      <h2
        id={headingId}
        className={cn('text-heading-3', styles['workout-correction-form__heading'])}
      >
        Correct {workoutTitleOf(submittedWorkout.workoutProcedure)}
      </h2>
      {setsFixed && (
        <p className={cn('text-body-2', styles['workout-correction-form__sets-fixed'])}>
          The server gave no answer, so this correction may already be saved and its sets can’t be
          changed. Save it again to make sure.
        </p>
      )}
      <ol className={styles['workout-correction-form__exercises']}>
        {SubmittedWorkout.plannedWorkoutBefore(submittedWorkout).plannedWorkoutExercises.map(
          (plannedWorkoutExercise) => {
            const exerciseId = PlannedWorkout.exerciseIdOf(plannedWorkoutExercise)
            return (
              <PlannedWorkoutExercise
                key={exerciseId}
                plannedWorkoutExercise={plannedWorkoutExercise}
                enteredSetReps={enteredSetRepsAt(exerciseId)}
                holdsNextSet={false}
                setsDisabled={pending || setsFixed}
                choosingSetIndex={pipe(
                  openSetChoices,
                  Option.filter((open) => open.exerciseId === exerciseId),
                  Option.map(({ setIndex }) => setIndex)
                )}
                onChoosingSetIndexChange={(choosingSetIndex) => {
                  setOpenSetChoices(
                    Option.map(choosingSetIndex, (setIndex) => ({ exerciseId, setIndex }))
                  )
                }}
                onEnterSetReps={({ setIndex, setReps }) => {
                  setEnteredSetRepsByExerciseId((entered) =>
                    EffectRecord.set(
                      entered,
                      exerciseId,
                      Arr.replace(
                        Option.getOrElse(EffectRecord.get(entered, exerciseId), () => []),
                        setIndex,
                        setReps
                      )
                    )
                  )
                }}
              />
            )
          }
        )}
      </ol>
      <section
        className={styles['workout-correction-form__decisions']}
        aria-labelledby={decisionsHeadingId}
      >
        <h3
          id={decisionsHeadingId}
          className={cn('text-heading-2', styles['workout-correction-form__decisions-heading'])}
        >
          After Saving
        </h3>
        <ErrorBanner
          error={Either.getLeft(corrected).pipe(
            Option.map((refusal) => refusalAsReadOf(submittedWorkout, refusal)),
            Option.getOrNull
          )}
        />
        {Either.getRight(corrected).pipe(
          Option.map(({ submitted }) => (
            <ExerciseRequestProgressList
              key="decisions"
              submitted={submitted}
              decisionBefore={decisionBefore}
            />
          )),
          Option.getOrNull
        )}
      </section>
      <ErrorBanner error={error} />
      {anySetEntered ? null : (
        <p className={cn('text-body-4', styles['workout-correction-form__guidance'])}>
          A workout needs at least one set. To take this workout off your record, cancel and remove
          it.
        </p>
      )}
      {repsAreAsRecorded && !setsFixed ? (
        <p className={cn('text-body-4', styles['workout-correction-form__guidance'])}>
          Tap a set to change its reps. Nothing is saved until you save.
        </p>
      ) : null}
      <div className={styles['workout-correction-form__actions']}>
        <button
          type="submit"
          className={cn('button-4 filled', styles['workout-correction-form__action'])}
          disabled={
            pending ||
            !anySetEntered ||
            Either.isLeft(corrected) ||
            (repsAreAsRecorded && !setsFixed)
          }
        >
          {pending ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          className={cn('button-4 outline', styles['workout-correction-form__action'])}
          disabled={pending}
          onClick={cancelCorrection}
        >
          Cancel
        </button>
      </div>
    </form>
  )
}

export { WorkoutCorrectionForm }
export type { WorkoutCorrectionFormProps }
