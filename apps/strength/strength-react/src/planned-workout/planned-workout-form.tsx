import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import {
  ExerciseRequest,
  PlannedWorkout,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, type DateTime, Option, Record as EffectRecord } from 'effect'
import type { JSX, SubmitEvent } from 'react'
import { useId, useState } from 'react'

import { useFormState } from '../form/use-form-state.ts'
import type { EnteredSetReps } from './entered-set-reps.ts'
import { PlannedWorkoutExercise } from './planned-workout-exercise.tsx'
import { SetsNotEnteredConfirmDialog } from './sets-not-entered-confirm-dialog.tsx'
import type { WorkoutEntry } from './workout-entry.ts'
import type { WorkoutSubmission } from './workout-submission.ts'
import styles from './planned-workout-form.module.css'

interface PlannedWorkoutFormProps {
  /** The workout due, as `PlannedWorkout.make` planned it. */
  readonly plannedWorkout: PlannedWorkout.Type
  /** What was entered of this planned workout before, to carry on from; nothing when absent. */
  readonly resumedEntry?: Option.Option<WorkoutEntry>
  /**
   * Called with everything entered so far after each set entered — a tap on a
   * set not done, or a choice from a done set's reps row — for the caller to keep.
   */
  readonly onEntryChange?: (workoutEntry: WorkoutEntry) => void
  /**
   * The clock, read when the first set is entered (the workout's start) and
   * when it is submitted (its end) — never while rendering.
   */
  readonly now: () => DateTime.Utc
  /**
   * Called once per workout submitted with the reps entered and the workout's
   * span: on "Submit workout" when every set is entered, else once the lifter
   * confirms finishing with sets not entered.
   */
  readonly onSubmit: (workoutSubmission: WorkoutSubmission) => void
  /** The submitted workout is being written: every control is disabled until it settles. */
  readonly pending?: boolean
  /**
   * The sets entered are fixed — a failed write's retry writes them again —
   * so the set buttons are disabled, a line above them says why, and "Submit
   * workout" stays enabled.
   */
  readonly setsFixed?: boolean
  /**
   * Why the last write failed — e.g. a mutation's `error`, passed straight
   * through — shown in an `ErrorBanner`; `null` or absent when it didn't.
   */
  readonly error?: unknown
}

/** Nothing entered yet. */
const EMPTY_WORKOUT_ENTRY: WorkoutEntry = {
  enteredSetRepsByExerciseId: {},
  start: Option.none(),
}

/**
 * `PlannedWorkoutView`'s body for one planned workout: its heading, an
 * exercise card per exercise and the submit action, holding the reps entered
 * so far.
 */
const PlannedWorkoutForm = ({
  plannedWorkout,
  resumedEntry = Option.none(),
  onEntryChange,
  now,
  onSubmit,
  pending = false,
  setsFixed = false,
  error,
}: PlannedWorkoutFormProps): JSX.Element => {
  const headingId = useId()
  const form = useFormState(() => Option.getOrElse(resumedEntry, () => EMPTY_WORKOUT_ENTRY))
  const [confirmingSetsNotEntered, setConfirmingSetsNotEntered] = useState(false)
  /** The one set whose reps choices are open, if any: opening another's closes them. */
  const [openSetChoices, setOpenSetChoices] = useState<
    Option.Option<{ readonly exerciseId: string; readonly setIndex: number }>
  >(Option.none())

  const enteredSetRepsOf = (plannedWorkoutExercise: PlannedWorkout.Exercise): EnteredSetReps =>
    Option.getOrElse(
      EffectRecord.get(
        form.value.enteredSetRepsByExerciseId,
        PlannedWorkout.exerciseIdOf(plannedWorkoutExercise)
      ),
      () =>
        Arr.replicate(
          Option.none<number>(),
          ExerciseRequest.setsOf(plannedWorkoutExercise.exerciseRequest)
        )
    )
  const setRepsByExerciseId: PlannedWorkout.SetRepsByExerciseId = Object.fromEntries(
    plannedWorkout.plannedWorkoutExercises.flatMap((plannedWorkoutExercise) => {
      const setReps = Arr.getSomes(enteredSetRepsOf(plannedWorkoutExercise))
      return setReps.length === 0
        ? []
        : [[PlannedWorkout.exerciseIdOf(plannedWorkoutExercise), setReps] as const]
    })
  )
  const anySetEntered = Object.keys(setRepsByExerciseId).length > 0
  const setsNotEnteredCount = plannedWorkout.plannedWorkoutExercises
    .flatMap(enteredSetRepsOf)
    .filter(Option.isNone).length
  /** The first exercise with a set not done, which holds the next set to do. */
  const exerciseHoldingNextSet = Arr.findFirst(
    plannedWorkout.plannedWorkoutExercises,
    (plannedWorkoutExercise) => Arr.some(enteredSetRepsOf(plannedWorkoutExercise), Option.isNone)
  )

  const choosingSetIndexOf = (
    plannedWorkoutExercise: PlannedWorkout.Exercise
  ): Option.Option<number> =>
    openSetChoices.pipe(
      Option.filter(
        ({ exerciseId }) => exerciseId === PlannedWorkout.exerciseIdOf(plannedWorkoutExercise)
      ),
      Option.map(({ setIndex }) => setIndex)
    )

  const enterSetReps = (
    plannedWorkoutExercise: PlannedWorkout.Exercise,
    { setIndex, setReps }: { readonly setIndex: number; readonly setReps: Option.Option<number> }
  ): void => {
    const enteredSetRepsByExerciseId = EffectRecord.set(
      form.value.enteredSetRepsByExerciseId,
      PlannedWorkout.exerciseIdOf(plannedWorkoutExercise),
      Arr.replace(enteredSetRepsOf(plannedWorkoutExercise), setIndex, setReps)
    )
    const anySetStillEntered = Object.values(enteredSetRepsByExerciseId).some((enteredSetReps) =>
      enteredSetReps.some(Option.isSome)
    )
    const workoutEntry: WorkoutEntry = {
      enteredSetRepsByExerciseId,
      // With every set back to not done the workout has not started: the next set reads the clock.
      start: anySetStillEntered
        ? Option.orElse(form.value.start, () => Option.some(now()))
        : Option.none(),
    }
    form.replace(workoutEntry)
    onEntryChange?.(workoutEntry)
  }

  const submitWorkout = (): void => {
    const end = now()
    onSubmit({ setRepsByExerciseId, start: Option.getOrElse(form.value.start, () => end), end })
  }

  const submit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (!anySetEntered) return
    // Fixed sets were confirmed, if they needed it, when they were first submitted.
    if (setsNotEnteredCount > 0 && !setsFixed) setConfirmingSetsNotEntered(true)
    else submitWorkout()
  }

  const dayLabel = TrainingPlanDefinition.Day.labelOf(plannedWorkout.trainingPlanDefinitionDay)
  return (
    <form
      className={styles['planned-workout-form']}
      aria-labelledby={headingId}
      noValidate
      onSubmit={submit}
    >
      <h2 id={headingId} className={cn('text-heading-3', styles['planned-workout-form__heading'])}>
        Workout {dayLabel}
      </h2>
      <ErrorBanner error={error} />
      {setsFixed && (
        <p className={cn('text-body-2', styles['planned-workout-form__sets-fixed'])}>
          Part of this workout may already be saved, so its sets can’t be changed. Submit it again
          to finish saving it.
        </p>
      )}
      <ol className={styles['planned-workout-form__exercises']}>
        {plannedWorkout.plannedWorkoutExercises.map((plannedWorkoutExercise) => (
          <PlannedWorkoutExercise
            key={PlannedWorkout.exerciseIdOf(plannedWorkoutExercise)}
            plannedWorkoutExercise={plannedWorkoutExercise}
            enteredSetReps={enteredSetRepsOf(plannedWorkoutExercise)}
            holdsNextSet={Option.contains(exerciseHoldingNextSet, plannedWorkoutExercise)}
            setsDisabled={pending || setsFixed}
            choosingSetIndex={choosingSetIndexOf(plannedWorkoutExercise)}
            onChoosingSetIndexChange={(choosingSetIndex) => {
              setOpenSetChoices(
                Option.map(choosingSetIndex, (setIndex) => ({
                  exerciseId: PlannedWorkout.exerciseIdOf(plannedWorkoutExercise),
                  setIndex,
                }))
              )
            }}
            onEnterSetReps={(enteredSet) => {
              enterSetReps(plannedWorkoutExercise, enteredSet)
            }}
          />
        ))}
      </ol>
      <div className={styles['planned-workout-form__actions']}>
        <button
          type="submit"
          className={cn('button-4 filled', styles['planned-workout-form__submit'])}
          disabled={pending || !anySetEntered}
        >
          {pending ? 'Submitting…' : 'Submit workout'}
        </button>
      </div>
      <SetsNotEnteredConfirmDialog
        open={confirmingSetsNotEntered}
        setsNotEnteredCount={setsNotEnteredCount}
        pending={pending}
        onConfirm={() => {
          setConfirmingSetsNotEntered(false)
          submitWorkout()
        }}
        onCancel={() => {
          setConfirmingSetsNotEntered(false)
        }}
      />
    </form>
  )
}

export { PlannedWorkoutForm }
export type { PlannedWorkoutFormProps }
