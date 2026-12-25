import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Option } from 'effect'
import type { JSX } from 'react'

import styles from './set-reps-choices.module.css'

/**
 * The reps a done set can be put right to, as a row of buttons under the
 * exercise's sets: every count from 0 to the reps asked for, the one entered
 * pressed, and "Not done" to clear the set.
 */
const SetRepsChoices = ({
  exerciseName,
  setIndex,
  setReps,
  repsAskedFor,
  domId,
  onChoose,
}: {
  readonly exerciseName: string
  /** The set's 0-based index; its label counts from 1. */
  readonly setIndex: number
  /** The reps entered for the set. */
  readonly setReps: number
  readonly repsAskedFor: number
  /** The DOM id its set button's `aria-controls` names. */
  readonly domId: string
  /** Called with the reps chosen, or `None` for "Not done". */
  readonly onChoose: (setReps: Option.Option<number>) => void
}): JSX.Element => (
  <div
    id={domId}
    className={styles['set-reps-choices']}
    role="group"
    aria-label={`${exerciseName} set ${setIndex + 1} reps`}
  >
    <div className={styles['set-reps-choices__header']}>
      <span className={cn('text-body-4', styles['set-reps-choices__caption'])}>
        Set {setIndex + 1} reps
      </span>
      <button
        type="button"
        className={cn('button-3 outline', styles['set-reps-choices__not-done'])}
        onClick={() => {
          onChoose(Option.none())
        }}
      >
        Not done
      </button>
    </div>
    <div className={styles['set-reps-choices__counts']}>
      {Arr.makeBy(repsAskedFor + 1, (reps) => (
        <button
          key={reps}
          type="button"
          className={cn(
            reps === setReps ? 'button-4 filled' : 'button-4 outline',
            styles['set-reps-choices__count']
          )}
          aria-pressed={reps === setReps}
          onClick={() => {
            onChoose(Option.some(reps))
          }}
        >
          {reps}
        </button>
      ))}
    </div>
  </div>
)

export { SetRepsChoices }
