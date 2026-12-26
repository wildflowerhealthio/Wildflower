import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import type { Load, PlannedWorkout } from '@wildflowerhealthio/strength-core'
import { Option } from 'effect'
import { type JSX, useRef, useState } from 'react'

import { ExerciseLoadEditor } from './exercise-load-editor.tsx'
import styles from './exercise-load-change.module.css'

/**
 * "Change weight" on one exercise of a planned workout: the button, and once
 * tapped the {@link ExerciseLoadEditor} in its place until the lifter cancels
 * or saves the load the exercise already has.
 *
 * @remarks
 * A saved load stays in the open editor while it is written, and a change
 * whose write got no answer (`unwrittenLoad`) holds the editor open on that load
 * until it is written. Key this by the exercise's `ExerciseRequest`: the
 * written change issues another one, which closes the editor. Closing it with
 * nothing saved puts focus back on "Change weight", as the reps choices put it
 * back on their set.
 */
const ExerciseLoadChange = ({
  exerciseName,
  plannedWorkoutExercise,
  hasEnteredSets,
  unwrittenLoad,
  disabled,
  onChangeLoad,
}: {
  readonly exerciseName: string
  readonly plannedWorkoutExercise: PlannedWorkout.Exercise
  /** Whether a set is entered for the exercise: saving another load clears them. */
  readonly hasEnteredSets: boolean
  /** The load of a change of the exercise's whose write got no answer; `None` with none. */
  readonly unwrittenLoad: Option.Option<Load.Type>
  /** A write is under way, or another change comes first: the button, or the editor's controls, are disabled. */
  readonly disabled: boolean
  /** Called with the load saved, another than the one the exercise has. */
  readonly onChangeLoad: (load: Load.Type) => void
}): JSX.Element => {
  const [editing, setEditing] = useState(false)
  /** The editor was just closed from inside it: the button it gives way to takes focus. */
  const focusOnReturn = useRef(false)
  return editing || Option.isSome(unwrittenLoad) ? (
    <ExerciseLoadEditor
      exerciseName={exerciseName}
      plannedWorkoutExercise={plannedWorkoutExercise}
      hasEnteredSets={hasEnteredSets}
      unwrittenLoad={unwrittenLoad}
      disabled={disabled}
      onSave={onChangeLoad}
      onClose={() => {
        focusOnReturn.current = true
        setEditing(false)
      }}
    />
  ) : (
    <button
      ref={(button) => {
        if (button === null || !focusOnReturn.current) return
        focusOnReturn.current = false
        button.focus()
      }}
      type="button"
      className={cn('button-3 ghost', styles['exercise-load-change'])}
      aria-label={`Change ${exerciseName} weight`}
      disabled={disabled}
      onClick={() => {
        setEditing(true)
      }}
    >
      Change weight
    </button>
  )
}

export { ExerciseLoadChange }
