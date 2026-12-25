import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Field } from '@wildflowerhealthio/react-tundraish'
import {
  ExerciseRequest,
  Load,
  type PlannedWorkout,
  TrainingPlanDefinition,
} from '@wildflowerhealthio/strength-core'
import { Either, Option, pipe, Schema } from 'effect'
import { type JSX, useId, useState } from 'react'

import { enteredNumber, numberText } from '../form/entered-number.ts'
import { ProblemLine } from '../form/problem-line.tsx'
import { formatLoad, formatLoadAmount, formatUnit } from '../load-format.ts'
import styles from './exercise-load-editor.module.css'

/**
 * The editor's text as the `Load` the exercise may work at, in its rule's
 * unit — or the problem to show above the buttons, in the lifter's words: the
 * text spells no number, or `strength-core` refuses the load
 * (`TrainingPlanDefinition.ProgressionRule.startingLoadSchema`), which for a
 * number in the rule's unit is a load under its minimum.
 */
const loadFromText = ({
  progressionRule,
  text,
}: {
  readonly progressionRule: TrainingPlanDefinition.ProgressionRule.Type
  readonly text: string
}): Either.Either<Load.Type, string> => {
  const unit = TrainingPlanDefinition.ProgressionRule.unitOf(progressionRule)
  return Either.flatMap(enteredNumber(text), (value) =>
    pipe(
      Load.make({ value, unit }),
      Either.flatMap(
        Schema.validateEither(
          TrainingPlanDefinition.ProgressionRule.startingLoadSchema(progressionRule)
        )
      ),
      Either.mapLeft(
        () =>
          `Enter a weight of at least ${formatLoadAmount(
            TrainingPlanDefinition.ProgressionRule.minimumLoadOf(progressionRule)
          )} ${formatUnit(unit)}.`
      )
    )
  )
}

/**
 * The editor "Change weight" opens on one exercise of a planned workout: its
 * load as text on a decimal keypad, starting at the load it has, over "Save"
 * and "Cancel".
 *
 * @remarks
 * "Save" (or Enter in the field) checks the text as `strength-core` checks
 * a starting load; a refusal is said above the buttons, and from then on
 * tracks the text. A load `ExerciseRequest.changeLoad` accepts goes to
 * `onSave` — unless it is the load the exercise already has, which changes
 * nothing and closes the editor as "Cancel" does. While the exercise has sets
 * entered, a line above the buttons says saving clears them.
 *
 * A change whose write failed may have partly landed, so it can no longer be
 * edited or cancelled: with an `unwrittenLoad` the field holds that load,
 * disabled, "Cancel" is disabled, a line above the buttons says why, and
 * "Save" hands `onSave` the same load again.
 *
 * The editor sits inside the planned workout's form, so it is no form of its
 * own: its buttons are plain buttons, and Enter in its field saves the load
 * rather than submitting the workout.
 */
const ExerciseLoadEditor = ({
  exerciseName,
  plannedWorkoutExercise,
  hasEnteredSets,
  unwrittenLoad,
  disabled,
  onSave,
  onClose,
}: {
  readonly exerciseName: string
  readonly plannedWorkoutExercise: PlannedWorkout.Exercise
  /** Whether a set is entered for the exercise: saving another load clears them. */
  readonly hasEnteredSets: boolean
  /** The load a change of the exercise's that failed to write was to; `None` with none. */
  readonly unwrittenLoad: Option.Option<Load.Type>
  /** A write is under way: the field and both buttons are disabled. */
  readonly disabled: boolean
  /** Called with the load saved, another than the one the exercise has. */
  readonly onSave: (load: Load.Type) => void
  /** Called when the editor is done with nothing to save. */
  readonly onClose: () => void
}): JSX.Element => {
  const fieldId = useId()
  const progressionRule = TrainingPlanDefinition.Exercise.progressionRuleOf(
    plannedWorkoutExercise.trainingPlanDefinitionExercise
  )
  const currentLoad = ExerciseRequest.loadOf(plannedWorkoutExercise.exerciseRequest)
  const [enteredText, setEnteredText] = useState(() => numberText(Load.valueOf(currentLoad)))
  const [saveAttempted, setSaveAttempted] = useState(false)
  const text = pipe(
    Option.map(unwrittenLoad, (load) => numberText(Load.valueOf(load))),
    Option.getOrElse(() => enteredText)
  )
  const enteredLoad = loadFromText({ progressionRule, text })
  const fixed = Option.isSome(unwrittenLoad)

  const save = (): void => {
    setSaveAttempted(true)
    Either.match(enteredLoad, {
      onLeft: () => undefined,
      onRight: (load) => {
        if (
          Load.valueOf(load) === Load.valueOf(currentLoad) &&
          Load.unitOf(load) === Load.unitOf(currentLoad)
        )
          onClose()
        else onSave(load)
      },
    })
  }

  return (
    <div
      className={styles['exercise-load-editor']}
      role="group"
      aria-label={`Change ${exerciseName} weight`}
    >
      <Field
        label={`${exerciseName} weight (${formatUnit(
          TrainingPlanDefinition.ProgressionRule.unitOf(progressionRule)
        )})`}
        htmlFor={fieldId}
      >
        <input
          id={fieldId}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          className="input-3"
          value={text}
          disabled={disabled || fixed}
          autoFocus
          onFocus={(event) => {
            event.target.select()
          }}
          onChange={(event) => {
            setEnteredText(event.target.value)
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            save()
          }}
        />
      </Field>
      {pipe(
        Either.getLeft(enteredLoad),
        Option.filter(() => saveAttempted),
        Option.map((problem) => (
          <p key="problem" role="alert" className={styles['exercise-load-editor__message']}>
            <ProblemLine problem={problem} />
          </p>
        )),
        Option.getOrNull
      )}
      {fixed ? (
        <p className={cn('text-body-3', styles['exercise-load-editor__message'])}>
          Part of this change may already be saved, so it can’t be edited or cancelled. Save it
          again to finish.
        </p>
      ) : null}
      {hasEnteredSets ? (
        <p className={cn('text-body-3', styles['exercise-load-editor__message'])}>
          The sets entered for {exerciseName} were at {formatLoad(currentLoad)}, so saving another
          weight clears them.
        </p>
      ) : null}
      <div className={styles['exercise-load-editor__actions']}>
        <button
          type="button"
          className={cn('button-3 filled', styles['exercise-load-editor__action'])}
          disabled={disabled}
          onClick={save}
        >
          Save
        </button>
        <button
          type="button"
          className={cn('button-3 outline', styles['exercise-load-editor__action'])}
          disabled={disabled || fixed}
          onClick={onClose}
        >
          Cancel
        </button>
      </div>
    </div>
  )
}

export { ExerciseLoadEditor }
