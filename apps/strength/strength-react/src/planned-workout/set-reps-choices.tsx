import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Option } from 'effect'
import type { JSX } from 'react'
import { useState } from 'react'

import styles from './set-reps-choices.module.css'

/** The highest count "More" adds: past any set of a strength program, and two digits fit a count button. */
const HIGHEST_COUNT_ADDED = 99

/** How many counts one press of "More" adds. */
const COUNTS_ADDED_AT_ONCE = 5

/**
 * The counts the row shows, from 0 to `lastCount`. A count past both the reps
 * asked for and the highest "More" adds, as a mistyped record can hold, is one
 * button after the rest, not a button for every count up to it.
 */
const countsShown = ({
  lastCount,
  repsAskedFor,
}: {
  readonly lastCount: number
  readonly repsAskedFor: number
}): readonly number[] => {
  const highestInOrder = Math.max(repsAskedFor, HIGHEST_COUNT_ADDED)
  return lastCount > highestInOrder
    ? [...Arr.range(0, highestInOrder), lastCount]
    : Arr.range(0, lastCount)
}

/** The last of the counts "More" adds after `count`. */
const lastCountAddedAfter = (count: number): number =>
  Math.min(count + COUNTS_ADDED_AT_ONCE, HIGHEST_COUNT_ADDED)

/**
 * The reps a done set can be put right to, as a row of buttons under the
 * exercise's sets: every count from 0 to the reps asked for, or to the reps
 * entered when they are more, the one entered pressed; "More", which adds the
 * next five counts, up to 99; "Not clean", a toggle pressed while the set is
 * marked as made without clean form; and "Not done" to clear the set.
 *
 * @remarks
 * "More" puts focus on the first count it adds, so a keyboard goes on through
 * the new counts, and is still in the row when the last "More" is gone.
 */
const SetRepsChoices = ({
  exerciseName,
  setIndex,
  setReps,
  isClean,
  repsAskedFor,
  domId,
  onChoose,
  onChangeClean,
}: {
  readonly exerciseName: string
  /** The set's 0-based index; its label counts from 1. */
  readonly setIndex: number
  /** The reps entered for the set. */
  readonly setReps: number
  /** Whether the set is entered as clean; "Not clean" is pressed while it is not. */
  readonly isClean: boolean
  readonly repsAskedFor: number
  /** The DOM id its set button's `aria-controls` names. */
  readonly domId: string
  /** Called with the reps chosen, or `None` for "Not done". */
  readonly onChoose: (setReps: Option.Option<number>) => void
  /** Called on "Not clean" with whether the set is now clean: the other of `isClean`. */
  readonly onChangeClean: (isClean: boolean) => void
}): JSX.Element => {
  /** The last count shown when "More" was last pressed; `None` until it is. */
  const [lastCountBeforeMore, setLastCountBeforeMore] = useState(Option.none<number>())
  const lastCount = Math.max(
    repsAskedFor,
    setReps,
    ...Option.toArray(Option.map(lastCountBeforeMore, lastCountAddedAfter))
  )

  return (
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
        <div className={styles['set-reps-choices__actions']}>
          <button
            type="button"
            className={cn(
              'button-3 outline',
              styles['set-reps-choices__not-clean'],
              isClean ? null : styles['set-reps-choices__not-clean--pressed']
            )}
            aria-pressed={!isClean}
            onClick={() => {
              onChangeClean(!isClean)
            }}
          >
            <span className={styles['set-reps-choices__not-clean-badge']} aria-hidden>
              !
            </span>
            Not clean
          </button>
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
      </div>
      <div
        className={styles['set-reps-choices__counts']}
        // Enter held on "More" would go on to press the count its press moves focus to.
        onKeyDown={(event) => {
          if (event.key === 'Enter' && event.repeat) event.preventDefault()
        }}
      >
        {countsShown({ lastCount, repsAskedFor }).map((reps) => (
          <button
            key={reps}
            type="button"
            className={cn(
              reps === setReps ? 'button-4 filled' : 'button-4 outline',
              styles['set-reps-choices__count']
            )}
            aria-pressed={reps === setReps}
            // Read as the button mounts, which the first count added does on the press of "More".
            autoFocus={Option.contains(lastCountBeforeMore, reps - 1)}
            onClick={() => {
              onChoose(Option.some(reps))
            }}
          >
            {reps}
          </button>
        ))}
        {lastCount < HIGHEST_COUNT_ADDED ? (
          <button
            type="button"
            className={cn('button-3 outline', styles['set-reps-choices__more'])}
            aria-label={`More: up to ${lastCountAddedAfter(lastCount)} reps`}
            onClick={() => {
              setLastCountBeforeMore(Option.some(lastCount))
            }}
          >
            More
          </button>
        ) : null}
      </div>
    </div>
  )
}

export { SetRepsChoices }
