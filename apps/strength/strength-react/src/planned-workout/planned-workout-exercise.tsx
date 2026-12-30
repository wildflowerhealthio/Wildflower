import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import {
  BarbellLift,
  ExerciseConcept,
  ExerciseRequest,
  type Load,
  PlannedWorkout,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import { Array as Arr, Match, Option } from 'effect'
import type { JSX } from 'react'
import { useId } from 'react'

import { formatLoad } from '../load-format.ts'
import { barLoadingLineOf } from './bar-loading-line.ts'
import type { EnteredSet, EnteredSets } from './entered-sets.ts'
import { ExerciseLoadChange } from './exercise-load-change.tsx'
import { ExerciseWarmUp } from './exercise-warm-up.tsx'
import { failuresLineOf } from './failures-line.ts'
import { type SetMark, SetRepsButton } from './set-reps-button.tsx'
import { SetRepsChoices } from './set-reps-choices.tsx'
import styles from './planned-workout-exercise.module.css'

/** The exercise's name, from its exercise (definition). */
const exerciseNameOf = (plannedWorkoutExercise: PlannedWorkout.Exercise): string =>
  ExerciseConcept.nameOf(
    TrainingPlanDefinition.Exercise.exerciseConceptOf(
      plannedWorkoutExercise.trainingPlanDefinitionExercise
    )
  )

/**
 * One exercise of a planned workout: its name, its load (the largest thing
 * on it) with sets × reps, the weight for each side of the bar, "failure N of
 * M" once it has failed at its load, and a {@link SetRepsButton} per set.
 *
 * @remarks
 * A tap on a set not done enters the reps asked for, clean. A tap on a done
 * set opens its {@link SetRepsChoices} under the sets (the form keeps one
 * set's open at a time), and a tap on it again closes them; choosing a count,
 * "Not clean" or "Not done" enters it, closes them and puts focus back on the
 * set. A set keeps its mark of not clean while its reps change, and is clean
 * again once entered after "Not done".
 * "Change weight" ({@link ExerciseLoadChange}) sits under the load it
 * changes, and its editor opens there, above the sets. Its warm-up sets
 * ({@link ExerciseWarmUp}) open beside it, when it has any. The weight a side
 * and the warm-up are for the lifter at the rack, so a workout already
 * submitted shows neither.
 */
const PlannedWorkoutExercise = ({
  plannedWorkoutExercise,
  enteredSets,
  holdsNextSet,
  setsDisabled,
  choosingSetIndex,
  onChoosingSetIndexChange,
  onEnterSetReps,
  onMarkSetClean,
  unwrittenLoad = Option.none(),
  loadChangeDisabled = false,
  onChangeLoad,
}: {
  readonly plannedWorkoutExercise: PlannedWorkout.Exercise
  /** Each of its sets as entered so far. */
  readonly enteredSets: EnteredSets
  /** Its first set not done is the workout's next set to do, which its button marks. */
  readonly holdsNextSet: boolean
  /**
   * The set buttons are disabled — the workout is being written, or its sets
   * are fixed — and no reps choices show.
   */
  readonly setsDisabled: boolean
  /** The set whose reps choices are open, if it is one of this exercise's. */
  readonly choosingSetIndex: Option.Option<number>
  /** Called to open a set's reps choices (closing any others in the workout) or, with `None`, close them. */
  readonly onChoosingSetIndexChange: (choosingSetIndex: Option.Option<number>) => void
  /**
   * Called with a set's index and the reps it now holds (`None`: not done).
   * A set entered from not done is clean; one already done keeps whether it
   * was.
   */
  readonly onEnterSetReps: (enteredSet: {
    readonly setIndex: number
    readonly setReps: Option.Option<number>
  }) => void
  /** Called with a done set's index and whether it is now clean, on "Not clean". */
  readonly onMarkSetClean: (markedSet: {
    readonly setIndex: number
    readonly isClean: boolean
  }) => void
  /** The load of a change of the exercise's whose write got no answer; `None` with none. */
  readonly unwrittenLoad?: Option.Option<Load.Type>
  /** "Change weight" and its editor are disabled: a write is under way, or another change comes first. */
  readonly loadChangeDisabled?: boolean
  /**
   * Called with the load the lifter saved for the exercise, another than the
   * one it has. Absent where the load is not the lifter's to change (a
   * workout already submitted): "Change weight", the weight a side and the warm-up
   * are then not shown.
   */
  readonly onChangeLoad?: (load: Load.Type) => void
}): JSX.Element => {
  const domId = useId()
  const { exerciseRequest } = plannedWorkoutExercise
  const exerciseName = exerciseNameOf(plannedWorkoutExercise)
  const repsAskedFor = ExerciseRequest.repsOf(exerciseRequest)
  const consecutiveFailures = PlannedWorkout.consecutiveFailuresOf(plannedWorkoutExercise)
  const nextSetIndex = holdsNextSet ? Arr.findFirstIndex(enteredSets, Option.isNone) : Option.none()
  const setButtonDomIdOf = (setIndex: number): string => `${domId}-set-${setIndex}`
  const choicesDomId = `${domId}-choices`
  const isStillToLift = onChangeLoad !== undefined
  const barLoading = isStillToLift
    ? BarbellLift.barLoadingOf(plannedWorkoutExercise)
    : Option.none()
  const warmUpSets = isStillToLift ? BarbellLift.warmUpSetsOf(plannedWorkoutExercise) : []
  const shownChoicesSetIndex = setsDisabled ? Option.none() : choosingSetIndex

  const setMarkOf = (setIndex: number): SetMark =>
    Match.value(setIndex).pipe(
      Match.when(
        (index) => Option.contains(nextSetIndex, index),
        (): SetMark => 'next'
      ),
      Match.when(
        (index) => Option.contains(shownChoicesSetIndex, index),
        (): SetMark => 'choosing'
      ),
      Match.orElse((): SetMark => 'none')
    )

  const tapSet = (setIndex: number, enteredSet: Option.Option<EnteredSet>): void => {
    if (Option.isNone(enteredSet)) {
      onChoosingSetIndexChange(Option.none())
      onEnterSetReps({ setIndex, setReps: Option.some(repsAskedFor) })
    } else {
      onChoosingSetIndexChange(
        Option.contains(choosingSetIndex, setIndex) ? Option.none() : Option.some(setIndex)
      )
    }
  }

  const chooseSetReps = (setIndex: number, setReps: Option.Option<number>): void => {
    onChoosingSetIndexChange(Option.none())
    onEnterSetReps({ setIndex, setReps })
    document.getElementById(setButtonDomIdOf(setIndex))?.focus()
  }

  const markSetClean = (setIndex: number, isClean: boolean): void => {
    onChoosingSetIndexChange(Option.none())
    onMarkSetClean({ setIndex, isClean })
    document.getElementById(setButtonDomIdOf(setIndex))?.focus()
  }

  return (
    <li className={styles['planned-workout-exercise']}>
      <div className={styles['planned-workout-exercise__header']}>
        <h3 className={cn('text-heading-2', styles['planned-workout-exercise__name'])}>
          {exerciseName}
        </h3>
        <div className={styles['planned-workout-exercise__load-and-bar-loading']}>
          <p className={styles['planned-workout-exercise__prescription']}>
            <span className={cn('text-heading-5', styles['planned-workout-exercise__load'])}>
              {formatLoad(ExerciseRequest.loadOf(exerciseRequest))}
            </span>{' '}
            <span className={cn('text-heading-1', styles['planned-workout-exercise__sets-reps'])}>
              · {ExerciseRequest.setsOf(exerciseRequest)}×{repsAskedFor}
            </span>
          </p>
          {barLoading.pipe(
            Option.map((shownBarLoading) => (
              <p
                key="bar-loading"
                className={cn('text-heading-1', styles['planned-workout-exercise__bar-loading'])}
              >
                {barLoadingLineOf(shownBarLoading)}
              </p>
            )),
            Option.getOrNull
          )}
        </div>
      </div>
      {consecutiveFailures > 0 ? (
        <p className={cn('text-body-4', styles['planned-workout-exercise__failures'])}>
          {failuresLineOf(plannedWorkoutExercise)}
        </p>
      ) : null}
      {onChangeLoad === undefined ? null : (
        <div className={styles['planned-workout-exercise__load-actions']}>
          {warmUpSets.length > 0 ? (
            <ExerciseWarmUp exerciseName={exerciseName} warmUpSets={warmUpSets} />
          ) : null}
          <ExerciseLoadChange
            key={exerciseRequest.id}
            exerciseName={exerciseName}
            plannedWorkoutExercise={plannedWorkoutExercise}
            hasEnteredSets={enteredSets.some(Option.isSome)}
            unwrittenLoad={unwrittenLoad}
            disabled={loadChangeDisabled}
            onChangeLoad={onChangeLoad}
          />
        </div>
      )}
      <div
        className={styles['planned-workout-exercise__sets']}
        role="group"
        aria-label={`${exerciseName} sets`}
      >
        {enteredSets.map((enteredSet, setIndex) => (
          <SetRepsButton
            // oxlint-disable-next-line react/no-array-index-key -- sets have no id; set N is always the Nth button
            key={setIndex}
            domId={setButtonDomIdOf(setIndex)}
            exerciseName={exerciseName}
            setIndex={setIndex}
            enteredSet={enteredSet}
            repsAskedFor={repsAskedFor}
            mark={setMarkOf(setIndex)}
            choicesDomId={choicesDomId}
            disabled={setsDisabled}
            onTap={() => {
              tapSet(setIndex, enteredSet)
            }}
          />
        ))}
      </div>
      {shownChoicesSetIndex.pipe(
        Option.flatMap((setIndex) =>
          Option.map(Option.flatten(Arr.get(enteredSets, setIndex)), ({ reps, isClean }) => (
            <SetRepsChoices
              key={setIndex}
              exerciseName={exerciseName}
              setIndex={setIndex}
              setReps={reps}
              isClean={isClean}
              repsAskedFor={repsAskedFor}
              domId={choicesDomId}
              onChoose={(chosenSetReps) => {
                chooseSetReps(setIndex, chosenSetReps)
              }}
              onMarkClean={(isNowClean) => {
                markSetClean(setIndex, isNowClean)
              }}
            />
          ))
        ),
        Option.getOrNull
      )}
    </li>
  )
}

export { PlannedWorkoutExercise }
