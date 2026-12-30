import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import {
  ExerciseRequest,
  PlannedWorkout,
  SubmittedWorkout,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, Either, Option, pipe, Record as EffectRecord } from 'effect'
import type { JSX, SubmitEvent } from 'react'
import { useId, useState } from 'react'

import { PlannedWorkoutExercise } from '../planned-workout/planned-workout-exercise.tsx'
import {
  ExerciseRequestProgressList,
  type ProgressBefore,
} from '../submitted-workout/exercise-request-progress-list.tsx'
import { workoutTitleOf } from '../workout-title.ts'
import {
  correctionEntryAfterRead,
  correctionEntryOpenedOn,
  type CorrectionSet,
  type CorrectionSetsByExerciseId,
  performedSetsOf,
  sameSets,
  setsAt,
} from './correction-entry.ts'
import styles from './workout-correction-form.module.css'

/** What "Save" hands back: the sets entered, and the recorded sets they were entered over, each by exercise id. */
interface CorrectionToSave {
  readonly setsByExerciseId: PlannedWorkout.SetsByExerciseId
  readonly recordedSetsByExerciseId: PlannedWorkout.SetsByExerciseId
}

interface WorkoutCorrectionFormProps {
  /** The latest workout, with everything submitting it wrote. */
  readonly submittedWorkout: SubmittedWorkout.Type
  /**
   * The correction the sets entered make: `SubmittedWorkout.correct` over
   * `submittedWorkout`, with the ids the caller mints, or why there is none,
   * as an error whose message the lifter reads. Called while rendering, to
   * show what each decision becomes, or that message in their place.
   */
  readonly correct: (
    setsByExerciseId: PlannedWorkout.SetsByExerciseId
  ) => Either.Either<SubmittedWorkout.Corrected, unknown>
  /**
   * Called on "Save" with the sets entered and the recorded sets they were
   * entered over: the caller makes the correction again from the record as
   * it then reads, rather than writing the one shown, and can tell whether
   * that record still holds what the lifter saw.
   */
  readonly saveCorrection: (correctionToSave: CorrectionToSave) => void
  /** Called on "Cancel": the workout stays as recorded. */
  readonly cancelCorrection: () => void
  /**
   * The record is being read or the correction written: every control is
   * disabled until it settles.
   */
  readonly pending?: boolean
  /** The correction is being saved: "Save" says so. */
  readonly saving?: boolean
  /**
   * The sets entered are fixed: a write of them got no answer, so they may
   * already be saved and its retry writes them again. The set buttons are
   * disabled, a line above them says why, and "Save" stays enabled.
   */
  readonly setsFixed?: boolean
  /** Why the last write failed, shown in an `ErrorBanner`; `null` or absent when it didn't. */
  readonly error?: unknown
}

/** The sets entered at each exercise as `SubmittedWorkout.correct` takes them: a set not done is left out, and an exercise with none is absent. */
const setsToSaveByExerciseIdOf = (
  correctionSetsByExerciseId: CorrectionSetsByExerciseId
): PlannedWorkout.SetsByExerciseId =>
  pipe(
    correctionSetsByExerciseId,
    EffectRecord.map((correctionSets) => performedSetsOf(correctionSets)),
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
  saving = false,
  setsFixed = false,
  error,
}: WorkoutCorrectionFormProps): JSX.Element => {
  const headingId = useId()
  const decisionsHeadingId = useId()
  const [correctionEntryAsHeld, setCorrectionEntry] = useState(() =>
    correctionEntryOpenedOn(submittedWorkout)
  )
  // A later read of the workout may hold other sets than the entry was seeded
  // from. Taken in during render, as the read arrives, rather than in an
  // effect, so no frame shows sets the record no longer holds.
  const correctionEntry = correctionEntryAfterRead(correctionEntryAsHeld, submittedWorkout)
  if (correctionEntry !== correctionEntryAsHeld) setCorrectionEntry(correctionEntry)
  const { enteredSetsByExerciseId, recordedSetsByExerciseId } = correctionEntry
  /** The one set whose reps choices are open, if any: opening another's closes them. */
  const [openSetChoices, setOpenSetChoices] = useState<
    Option.Option<{ readonly exerciseId: string; readonly setIndex: number }>
  >(Option.none())

  const enteredSetsAt = (exerciseId: string): readonly CorrectionSet[] =>
    setsAt(enteredSetsByExerciseId, exerciseId)
  const setsByExerciseId = setsToSaveByExerciseIdOf(enteredSetsByExerciseId)
  const anySetEntered = !EffectRecord.isEmptyReadonlyRecord(setsByExerciseId)
  const setsAreAsRecorded = Object.keys(recordedSetsByExerciseId).every((exerciseId) =>
    sameSets(enteredSetsAt(exerciseId), setsAt(recordedSetsByExerciseId, exerciseId))
  )
  const corrected = correct(setsByExerciseId)
  const progressBefore = (serviceRequestId: string): Option.Option<ProgressBefore> =>
    pipe(
      Arr.findFirst(
        submittedWorkout.submittedWorkoutExercises,
        ({ exerciseRequest }) => exerciseRequest.id === serviceRequestId
      ),
      Option.map((submittedWorkoutExercise) => ({
        decision: SubmittedWorkout.decisionOf(submittedWorkoutExercise),
        nextLoad: Option.map(
          Arr.head(submittedWorkoutExercise.nextExerciseRequests),
          ExerciseRequest.loadOf
        ),
      }))
    )

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (Either.isRight(corrected)) {
      saveCorrection({
        setsByExerciseId,
        recordedSetsByExerciseId: setsToSaveByExerciseIdOf(recordedSetsByExerciseId),
      })
    }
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
                enteredSets={enteredSetsAt(exerciseId).map(({ reps, isClean }) =>
                  Option.map(reps, (setReps) => ({ reps: setReps, isClean }))
                )}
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
                  setCorrectionEntry({
                    ...correctionEntry,
                    enteredSetsByExerciseId: EffectRecord.set(
                      enteredSetsByExerciseId,
                      exerciseId,
                      Arr.modify(enteredSetsAt(exerciseId), setIndex, (enteredSet) => ({
                        ...enteredSet,
                        reps: setReps,
                        // A set made not done is clean again, as one entered from not done is.
                        isClean: Option.isNone(setReps) || enteredSet.isClean,
                      }))
                    ),
                  })
                }}
                onMarkSetClean={({ setIndex, isClean }) => {
                  setCorrectionEntry({
                    ...correctionEntry,
                    enteredSetsByExerciseId: EffectRecord.set(
                      enteredSetsByExerciseId,
                      exerciseId,
                      Arr.modify(enteredSetsAt(exerciseId), setIndex, (enteredSet) => ({
                        ...enteredSet,
                        isClean,
                      }))
                    ),
                  })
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
        <ErrorBanner error={Either.getLeft(corrected).pipe(Option.getOrNull)} />
        {Either.getRight(corrected).pipe(
          Option.map(({ submitted }) => (
            <ExerciseRequestProgressList
              key="decisions"
              submitted={submitted}
              progressBefore={progressBefore}
            />
          )),
          Option.getOrNull
        )}
      </section>
      <ErrorBanner error={error} />
      {correctionEntry.recordedChangedElsewhere ? (
        <p className={cn('text-body-2', styles['workout-correction-form__changed-elsewhere'])}>
          This workout’s sets were changed somewhere else after you opened it. The lifts you had not
          changed now show the sets recorded. Check every lift before you save.
        </p>
      ) : null}
      {anySetEntered ? null : (
        <p className={cn('text-body-4', styles['workout-correction-form__guidance'])}>
          A workout needs at least one set. To take this workout off your record, cancel and remove
          it.
        </p>
      )}
      {setsAreAsRecorded && !setsFixed ? (
        <p className={cn('text-body-4', styles['workout-correction-form__guidance'])}>
          Tap a set to change its reps or mark it not clean. Nothing is saved until you save.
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
            (setsAreAsRecorded && !setsFixed)
          }
        >
          {saving ? 'Saving…' : 'Save'}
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
export type { CorrectionToSave, WorkoutCorrectionFormProps }
