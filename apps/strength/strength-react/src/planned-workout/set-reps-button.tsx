import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Match, Option } from 'effect'
import type { JSX } from 'react'

import styles from './set-reps-button.module.css'

/**
 * What sets one set button apart from the others: it is the next set to do,
 * its reps choices are open, or neither.
 */
type SetMark = 'next' | 'choosing' | 'none'

/** A done set's reps against those asked for, as its label reads them: `"4 of 5 reps"`, or `"8 reps, 5 asked for"` when they are more. */
const repsLabelOf = ({
  reps,
  repsAskedFor,
}: {
  readonly reps: number
  readonly repsAskedFor: number
}): string =>
  reps > repsAskedFor
    ? `${reps} reps, ${repsAskedFor} asked for`
    : `${reps} of ${repsAskedFor} reps`

/**
 * One set of a planned exercise as a round button: blank while not done, the
 * reps entered once it is, and tinted when they fall short of the reps asked
 * for. Its label reads the set's state, e.g. `"Squat set 2: 4 of 5 reps"`.
 *
 * @remarks
 * The next set to do has a heavier ring and is `aria-current="step"`. A done
 * set says whether its reps choices are open (`aria-expanded`) and, while
 * they are, where they are (`aria-controls`).
 */
const SetRepsButton = ({
  domId,
  exerciseName,
  setIndex,
  setReps,
  repsAskedFor,
  mark,
  choicesDomId,
  disabled,
  onTap,
}: {
  /** The button's DOM id, which focus returns to once its reps are chosen. */
  readonly domId: string
  readonly exerciseName: string
  /** The set's 0-based index; its label counts from 1. */
  readonly setIndex: number
  /** The reps entered for the set; `None` while it is not done. */
  readonly setReps: Option.Option<number>
  readonly repsAskedFor: number
  readonly mark: SetMark
  /** The DOM id of the set's reps choices while they are open. */
  readonly choicesDomId: string
  readonly disabled: boolean
  readonly onTap: () => void
}): JSX.Element => (
  <button
    id={domId}
    type="button"
    className={cn(
      styles['set-reps-button'],
      Option.match(setReps, {
        onNone: () => styles['set-reps-button--not-done'],
        onSome: (reps) => (reps < repsAskedFor ? styles['set-reps-button--short'] : null),
      }),
      Match.value(mark).pipe(
        Match.when('next', () => styles['set-reps-button--next']),
        Match.when('choosing', () => styles['set-reps-button--choosing']),
        Match.when('none', () => null),
        Match.exhaustive
      ),
      'text-heading-3'
    )}
    aria-label={Option.match(setReps, {
      onNone: () => `${exerciseName} set ${setIndex + 1}: not done`,
      onSome: (reps) =>
        `${exerciseName} set ${setIndex + 1}: ${repsLabelOf({ reps, repsAskedFor })}`,
    })}
    aria-current={mark === 'next' ? 'step' : undefined}
    aria-expanded={Option.isSome(setReps) ? mark === 'choosing' : undefined}
    aria-controls={mark === 'choosing' ? choicesDomId : undefined}
    disabled={disabled}
    onClick={onTap}
  >
    {Option.getOrElse(Option.map(setReps, String), () => '')}
  </button>
)

export { SetRepsButton }
export type { SetMark }
