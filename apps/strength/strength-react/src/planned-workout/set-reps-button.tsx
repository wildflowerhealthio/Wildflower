import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Match, Option } from 'effect'
import type { JSX } from 'react'

import type { EnteredSet } from './entered-sets.ts'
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

/** A done set as its label reads it: its reps against those asked for, and `", not clean"` after them when it was not. */
const enteredSetLabelOf = ({
  enteredSet: { reps, isClean },
  repsAskedFor,
}: {
  readonly enteredSet: EnteredSet
  readonly repsAskedFor: number
}): string => `${repsLabelOf({ reps, repsAskedFor })}${isClean ? '' : ', not clean'}`

/**
 * One set of a planned exercise as a round button: blank while not done, the
 * reps entered once it is, and tinted when they fall short of the reps asked
 * for. A set that was not clean wears a "!" badge on its corner. Its label
 * reads the set's state, e.g. `"Squat set 2: 4 of 5 reps"` or
 * `"Squat set 3: 5 of 5 reps, not clean"`.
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
  enteredSet,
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
  /** The set as entered; `None` while it is not done. */
  readonly enteredSet: Option.Option<EnteredSet>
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
      Option.match(enteredSet, {
        onNone: () => styles['set-reps-button--not-done'],
        onSome: ({ reps }) => (reps < repsAskedFor ? styles['set-reps-button--short'] : null),
      }),
      Match.value(mark).pipe(
        Match.when('next', () => styles['set-reps-button--next']),
        Match.when('choosing', () => styles['set-reps-button--choosing']),
        Match.when('none', () => null),
        Match.exhaustive
      ),
      'text-heading-3'
    )}
    aria-label={Option.match(enteredSet, {
      onNone: () => `${exerciseName} set ${setIndex + 1}: not done`,
      onSome: (doneSet) =>
        `${exerciseName} set ${setIndex + 1}: ${enteredSetLabelOf({ enteredSet: doneSet, repsAskedFor })}`,
    })}
    aria-current={mark === 'next' ? 'step' : undefined}
    aria-expanded={Option.isSome(enteredSet) ? mark === 'choosing' : undefined}
    aria-controls={mark === 'choosing' ? choicesDomId : undefined}
    disabled={disabled}
    onClick={onTap}
  >
    {Option.getOrElse(
      Option.map(enteredSet, ({ reps }) => String(reps)),
      () => ''
    )}
    {enteredSet.pipe(
      Option.filter(({ isClean }) => !isClean),
      Option.map(() => (
        <span key="not-clean" className={styles['set-reps-button__not-clean']} aria-hidden>
          !
        </span>
      )),
      Option.getOrNull
    )}
  </button>
)

export { SetRepsButton }
export type { SetMark }
