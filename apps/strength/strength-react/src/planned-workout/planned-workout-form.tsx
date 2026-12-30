import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import {
  ExerciseRequest,
  type Load,
  PlannedWorkout,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, type DateTime, Option, pipe, Record as EffectRecord } from 'effect'
import type { JSX, Ref, SubmitEvent } from 'react'
import { useId, useState } from 'react'

import type { EnteredSet, EnteredSets } from './entered-sets.ts'
import { PlannedWorkoutExercise } from './planned-workout-exercise.tsx'
import { SetsNotEnteredConfirmDialog } from './sets-not-entered-confirm-dialog.tsx'
import type { WorkoutEntry } from './workout-entry.ts'
import type { WorkoutSubmission } from './workout-submission.ts'
import styles from './planned-workout-form.module.css'

interface PlannedWorkoutFormProps {
  /** The workout due, as `PlannedWorkout.make` planned it. */
  readonly plannedWorkout: PlannedWorkout.Type
  /** What is entered of this planned workout, which the caller holds; `None` with nothing entered. */
  readonly entry: Option.Option<WorkoutEntry>
  /**
   * Called with everything entered after each set entered — a tap on a
   * set not done, or a choice from a done set's reps row. It is entered once
   * the caller passes it back as `entry`.
   */
  readonly onEntryChange: (workoutEntry: WorkoutEntry) => void
  /**
   * The clock, read when the first set is entered (the workout's start) and
   * when it is submitted (its end) — never while rendering.
   */
  readonly now: () => DateTime.Utc
  /**
   * Called once per workout submitted with the sets entered and the workout's
   * span: on "Submit workout" when every set is entered, else once the lifter
   * confirms finishing with sets not entered.
   */
  readonly onSubmit: (workoutSubmission: WorkoutSubmission) => void
  /**
   * Called once per "Save" of an exercise's "Change weight" with the exercise
   * and the load to work at from now on, another than the one it has.
   */
  readonly onChangeLoad: (plannedWorkoutExercise: PlannedWorkout.Exercise, load: Load.Type) => void
  /**
   * A write is under way — the workout submitted, or a change of weight —
   * so every control is disabled until it settles.
   */
  readonly pending?: boolean
  /** The write under way is the workout's: "Submit workout" reads "Submitting…". */
  readonly submitting?: boolean
  /**
   * The sets entered are fixed — a write of them got no answer, and its retry
   * writes them again — so the set buttons are disabled, a line above "Submit
   * workout" says why, and that button stays enabled.
   */
  readonly setsFixed?: boolean
  /**
   * A change of one exercise's load whose write got no answer, so it may
   * already be saved: that exercise's editor stays open on the load, offering
   * only to save it again, and until it is written no other exercise offers
   * "Change weight" and "Submit workout" is disabled. `None` or absent with
   * none.
   */
  readonly unwrittenLoadChange?: Option.Option<{
    readonly plannedWorkoutExercise: PlannedWorkout.Exercise
    readonly load: Load.Type
  }>
  /**
   * Why the workout last submitted was refused or its write failed — e.g. a
   * mutation's `error`, passed straight through — shown in an `ErrorBanner`
   * above "Submit workout"; `null` or absent when it wasn't.
   */
  readonly submitError?: unknown
  /** Why the last change of weight failed, shown above the exercises; `null` or absent when it didn't. */
  readonly loadChangeError?: unknown
  /** The form's element, which takes focus only from a script. */
  readonly ref?: Ref<HTMLFormElement>
}

/** Nothing entered yet. */
const EMPTY_WORKOUT_ENTRY: WorkoutEntry = {
  enteredSetsByExerciseRequestId: {},
  start: Option.none(),
}

/**
 * `PlannedWorkoutView`'s body for one planned workout: its heading, an
 * exercise card per exercise and the submit action.
 */
const PlannedWorkoutForm = ({
  plannedWorkout,
  entry,
  onEntryChange,
  now,
  onSubmit,
  onChangeLoad,
  pending = false,
  submitting = false,
  setsFixed = false,
  unwrittenLoadChange = Option.none(),
  submitError,
  loadChangeError,
  ref,
}: PlannedWorkoutFormProps): JSX.Element => {
  const headingId = useId()
  const shownEntry = Option.getOrElse(entry, () => EMPTY_WORKOUT_ENTRY)
  const [confirmingSetsNotEntered, setConfirmingSetsNotEntered] = useState(false)
  /** The one set whose reps choices are open, if any: opening another's closes them. */
  const [openSetChoices, setOpenSetChoices] = useState<
    Option.Option<{ readonly exerciseId: string; readonly setIndex: number }>
  >(Option.none())

  const enteredSetsOf = (plannedWorkoutExercise: PlannedWorkout.Exercise): EnteredSets =>
    Option.getOrElse(
      EffectRecord.get(
        shownEntry.enteredSetsByExerciseRequestId,
        plannedWorkoutExercise.exerciseRequest.id
      ),
      () =>
        Arr.replicate(
          Option.none<EnteredSet>(),
          ExerciseRequest.setsOf(plannedWorkoutExercise.exerciseRequest)
        )
    )
  const setsByExerciseId: PlannedWorkout.SetsByExerciseId = Object.fromEntries(
    plannedWorkout.plannedWorkoutExercises.flatMap((plannedWorkoutExercise) => {
      const performedSets = Arr.getSomes(enteredSetsOf(plannedWorkoutExercise)).map(
        (enteredSet): PlannedWorkout.PerformedSet => ({ ...enteredSet, span: Option.none() })
      )
      return performedSets.length === 0
        ? []
        : [[PlannedWorkout.exerciseIdOf(plannedWorkoutExercise), performedSets] as const]
    })
  )
  const anySetEntered = Object.keys(setsByExerciseId).length > 0
  /**
   * When the first set still entered was: `None` once none is, as when a
   * changed exercise's sets were the only ones, so the next set reads the clock.
   */
  const start = anySetEntered ? shownEntry.start : Option.none()
  const setsNotEnteredCount = plannedWorkout.plannedWorkoutExercises
    .flatMap(enteredSetsOf)
    .filter(Option.isNone).length
  /** The first exercise with a set not done, which holds the next set to do. */
  const exerciseHoldingNextSet = Arr.findFirst(
    plannedWorkout.plannedWorkoutExercises,
    (plannedWorkoutExercise) => Arr.some(enteredSetsOf(plannedWorkoutExercise), Option.isNone)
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

  const enterSets = (
    plannedWorkoutExercise: PlannedWorkout.Exercise,
    enteredSets: EnteredSets
  ): void => {
    const enteredRequestId = plannedWorkoutExercise.exerciseRequest.id
    // Only the requests the workout works at: a changed exercise's sets at its old one are let go.
    const enteredSetsByExerciseRequestId: WorkoutEntry['enteredSetsByExerciseRequestId'] =
      Object.fromEntries(
        plannedWorkout.plannedWorkoutExercises.flatMap(({ exerciseRequest }) =>
          exerciseRequest.id === enteredRequestId
            ? [[enteredRequestId, enteredSets] as const]
            : Option.toArray(
                Option.map(
                  EffectRecord.get(shownEntry.enteredSetsByExerciseRequestId, exerciseRequest.id),
                  (keptSets) => [exerciseRequest.id, keptSets] as const
                )
              )
        )
      )
    const anySetStillEntered = Object.values(enteredSetsByExerciseRequestId).some((sets) =>
      sets.some(Option.isSome)
    )
    const workoutEntry: WorkoutEntry = {
      enteredSetsByExerciseRequestId,
      // With every set back to not done the workout has not started: the next set reads the clock.
      start: anySetStillEntered ? Option.orElse(start, () => Option.some(now())) : Option.none(),
    }
    onEntryChange(workoutEntry)
  }

  const submitWorkout = (): void => {
    const end = now()
    onSubmit({ setsByExerciseId, start: Option.getOrElse(start, () => end), end })
  }

  const unwrittenLoadOf = (
    plannedWorkoutExercise: PlannedWorkout.Exercise
  ): Option.Option<Load.Type> =>
    pipe(
      unwrittenLoadChange,
      Option.filter(
        (unwritten) =>
          PlannedWorkout.exerciseIdOf(unwritten.plannedWorkoutExercise) ===
          PlannedWorkout.exerciseIdOf(plannedWorkoutExercise)
      ),
      Option.map((unwritten) => unwritten.load)
    )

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
      ref={ref}
      tabIndex={-1}
      className={styles['planned-workout-form']}
      aria-labelledby={headingId}
      noValidate
      onSubmit={submit}
    >
      <h2 id={headingId} className={cn('text-heading-3', styles['planned-workout-form__heading'])}>
        Workout {dayLabel}
      </h2>
      <ErrorBanner error={loadChangeError} />
      <ol className={styles['planned-workout-form__exercises']}>
        {plannedWorkout.plannedWorkoutExercises.map((plannedWorkoutExercise) => (
          <PlannedWorkoutExercise
            key={PlannedWorkout.exerciseIdOf(plannedWorkoutExercise)}
            plannedWorkoutExercise={plannedWorkoutExercise}
            enteredSets={enteredSetsOf(plannedWorkoutExercise)}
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
            onEnterSetReps={({ setIndex, setReps }) => {
              enterSets(
                plannedWorkoutExercise,
                Arr.modify(
                  enteredSetsOf(plannedWorkoutExercise),
                  setIndex,
                  (enteredSet: Option.Option<EnteredSet>) =>
                    Option.map(setReps, (reps): EnteredSet => ({
                      reps,
                      // A set entered from not done is clean; a done one keeps whether it was.
                      isClean: Option.match(enteredSet, {
                        onNone: () => true,
                        onSome: ({ isClean }) => isClean,
                      }),
                    }))
                )
              )
            }}
            onMarkSetClean={({ setIndex, isClean }) => {
              enterSets(
                plannedWorkoutExercise,
                Arr.modify(
                  enteredSetsOf(plannedWorkoutExercise),
                  setIndex,
                  (enteredSet: Option.Option<EnteredSet>) =>
                    Option.map(enteredSet, (doneSet): EnteredSet => ({ ...doneSet, isClean }))
                )
              )
            }}
            unwrittenLoad={unwrittenLoadOf(plannedWorkoutExercise)}
            loadChangeDisabled={
              pending ||
              setsFixed ||
              (Option.isSome(unwrittenLoadChange) &&
                Option.isNone(unwrittenLoadOf(plannedWorkoutExercise)))
            }
            onChangeLoad={(load) => {
              onChangeLoad(plannedWorkoutExercise, load)
            }}
          />
        ))}
      </ol>
      <div className={styles['planned-workout-form__actions']}>
        <ErrorBanner error={submitError} />
        {setsFixed && (
          <p className={cn('text-body-2', styles['planned-workout-form__sets-fixed'])}>
            This workout may already be saved, so its sets can’t be changed. Submit it again to make
            sure.
          </p>
        )}
        <button
          type="submit"
          className={cn('button-4 filled', styles['planned-workout-form__submit'])}
          disabled={pending || !anySetEntered || Option.isSome(unwrittenLoadChange)}
        >
          {submitting ? 'Submitting…' : 'Submit workout'}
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
