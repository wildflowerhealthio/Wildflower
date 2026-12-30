import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Session, type WorkoutSubmission } from '@wildflowerhealthio/watch-lifts-core-js'
import { Option } from 'effect'
import { useId, useState, type JSX } from 'react'

import type { ExerciseSets } from './exercise-sets.ts'
import styles from './sets-to-check.module.css'

/** Props for {@link SetsToCheck}. */
interface SetsToCheckProps {
  readonly exerciseSets: ReadonlyArray<ExerciseSets>
  /** Whether a save is under way, so nothing may change. */
  readonly disabled: boolean
  readonly changeSet: (setChange: WorkoutSubmission.SetChange) => void
}

/** A set's reps as its button's label reads them: `Squat set 4: 5 reps, not clean`. */
const setLabelOf = ({
  name,
  setIndex,
  reps,
  isClean,
}: {
  readonly name: string
  readonly setIndex: number
  readonly reps: number
  readonly isClean: boolean
}): string =>
  `${name} set ${setIndex + 1}: ${reps === 1 ? '1 rep' : `${reps} reps`}${isClean ? '' : ', not clean'}`

/**
 * A finished workout's sets as the lifter checks them before saving: each
 * exercise's sets as round buttons, as in Strength's Today: a set short of
 * its reps tinted, one not clean with a "!" badge on its corner. One at a
 * time opens under them to change its reps, from 0 to the watch's 99, and to
 * mark it not clean.
 *
 * @remarks
 * Reps and form are all that change: no set is added or taken away, and none
 * moves in time.
 */
const SetsToCheck = ({ exerciseSets, disabled, changeSet }: SetsToCheckProps): JSX.Element => {
  const domId = useId()
  /** The set open for change, if any. */
  const [openSet, setOpenSet] = useState(
    Option.none<{ readonly exerciseId: string; readonly setIndex: number }>()
  )
  return (
    <ul className={styles['sets-to-check']}>
      {exerciseSets.map(({ exerciseId, name, loadText, repsAskedFor, sets }) => {
        const openSetIndex = openSet.pipe(
          Option.filter((open) => open.exerciseId === exerciseId),
          Option.map(({ setIndex }) => setIndex)
        )
        const isOpen = (setIndex: number): boolean => Option.contains(openSetIndex, setIndex)
        const panelDomId = `${domId}-${exerciseId}`
        return (
          <li key={exerciseId} className={styles['sets-to-check__exercise']}>
            <p className="text-body-3">
              <span className={styles['sets-to-check__name']}>{name}</span> {loadText}
            </p>
            {sets.length === 0 ? (
              <p className="text-body-3">No sets entered</p>
            ) : (
              <div className={styles['sets-to-check__sets']}>
                {sets.map(({ reps, isClean }, setIndex) => (
                  <button
                    // oxlint-disable-next-line react/no-array-index-key -- a set is its place in the exercise
                    key={setIndex}
                    type="button"
                    className={cn(
                      styles['sets-to-check__set'],
                      reps < repsAskedFor && styles['sets-to-check__set--short'],
                      isOpen(setIndex) && styles['sets-to-check__set--open'],
                      'text-heading-3'
                    )}
                    aria-label={setLabelOf({ name, setIndex, reps, isClean })}
                    aria-expanded={isOpen(setIndex)}
                    aria-controls={isOpen(setIndex) ? panelDomId : undefined}
                    disabled={disabled}
                    onClick={() => {
                      setOpenSet(
                        isOpen(setIndex) ? Option.none() : Option.some({ exerciseId, setIndex })
                      )
                    }}
                  >
                    {reps}
                    {!isClean && (
                      <span className={styles['sets-to-check__set-not-clean']} aria-hidden>
                        !
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
            {openSetIndex.pipe(
              Option.flatMap((setIndex) =>
                Option.map(Option.fromNullable(sets[setIndex]), (openSetShown) => ({
                  setIndex,
                  openSetShown,
                }))
              ),
              Option.map(({ setIndex, openSetShown }) => (
                <div
                  key="change"
                  id={panelDomId}
                  className={styles['sets-to-check__change']}
                  role="group"
                  aria-label={`${name} set ${setIndex + 1}`}
                >
                  <div className={styles['sets-to-check__header']}>
                    <span className={cn('text-body-4', styles['sets-to-check__caption'])}>
                      Set {setIndex + 1}
                    </span>
                    <button
                      type="button"
                      className={cn(
                        'button-3 outline',
                        styles['sets-to-check__not-clean-toggle'],
                        !openSetShown.isClean && styles['sets-to-check__not-clean-toggle--pressed']
                      )}
                      aria-pressed={!openSetShown.isClean}
                      disabled={disabled}
                      onClick={() => {
                        changeSet({
                          exerciseId,
                          setIndex,
                          reps: openSetShown.reps,
                          isClean: !openSetShown.isClean,
                        })
                      }}
                    >
                      <span className={styles['sets-to-check__not-clean-badge']} aria-hidden>
                        !
                      </span>
                      Not clean
                    </button>
                  </div>
                  <div className={styles['sets-to-check__controls']}>
                    <button
                      type="button"
                      className={cn('button-4 outline', styles['sets-to-check__step'])}
                      aria-label="One rep fewer"
                      disabled={disabled || openSetShown.reps <= 0}
                      onClick={() => {
                        changeSet({
                          exerciseId,
                          setIndex,
                          reps: openSetShown.reps - 1,
                          isClean: openSetShown.isClean,
                        })
                      }}
                    >
                      −
                    </button>
                    <output className={cn('text-heading-3', styles['sets-to-check__reps'])}>
                      {openSetShown.reps === 1 ? '1 rep' : `${openSetShown.reps} reps`}
                    </output>
                    <button
                      type="button"
                      className={cn('button-4 outline', styles['sets-to-check__step'])}
                      aria-label="One rep more"
                      disabled={disabled || openSetShown.reps >= Session.MAX_REPS}
                      onClick={() => {
                        changeSet({
                          exerciseId,
                          setIndex,
                          reps: openSetShown.reps + 1,
                          isClean: openSetShown.isClean,
                        })
                      }}
                    >
                      +
                    </button>
                  </div>
                </div>
              )),
              Option.getOrNull
            )}
          </li>
        )
      })}
    </ul>
  )
}

export { SetsToCheck, type SetsToCheckProps }
