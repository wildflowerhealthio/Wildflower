import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { FinishedWorkout, PhoneSettings } from '@wildflowerhealthio/watch-lifts-core-js'
import { Option } from 'effect'
import { useState, type JSX } from 'react'

import { dayTextOf } from './day-text.ts'
import { exerciseSetsOf } from './exercise-sets.ts'
import { RepsTable } from './waiting-workout-article.tsx'
import styles from './finished-workouts-on-phone.module.css'

/** The removal's hand-back, which leaves the weights typed into the table unsaved. */
const DONE_LABEL = 'Done, without saving the weights'

/** Props for {@link FinishedWorkoutsOnPhone}. */
interface FinishedWorkoutsOnPhoneProps {
  /** The finished workouts waiting on the phone. */
  readonly waitingWorkouts: FinishedWorkout.DecodedWaiting
  /** Where "Done" hands back to. */
  readonly returnTarget: ReturnTarget.Type
  /** Leaves the page for the hand-off URL. */
  readonly navigate: (url: string) => void
}

/**
 * The finished workouts on the phone, for a lifter who is not signing in:
 * each one's reps as the watch sent them, to enter by hand, and "Remove from
 * this phone", which takes effect at its own hand-back and can be undone
 * until then. Without a sign-in the page can't tell whether a record has
 * them, and saves nothing. The removal's hand-back carries no weights, and
 * the table's carries no removal, so each says so. Nothing when no workout
 * is waiting.
 */
const FinishedWorkoutsOnPhone = ({
  waitingWorkouts: { waiting, undecodable },
  returnTarget,
  navigate,
}: FinishedWorkoutsOnPhoneProps): JSX.Element | null => {
  const [removed, setRemoved] = useState<ReadonlyArray<FinishedWorkout.Id>>([])
  const isRemoved = (id: FinishedWorkout.Id): boolean =>
    removed.some((removedId) => FinishedWorkout.hasId(removedId, id))
  if (waiting.length === 0 && undecodable.length === 0) return null
  return (
    <section className={styles['finished-workouts-on-phone']} aria-label="Finished workouts">
      <h2 className="text-heading-2">Finished workouts</h2>
      {undecodable.length > 0 && (
        <ErrorBanner error="Some finished workouts on this phone could not be read, so they are not listed here. They are still on the phone." />
      )}
      {waiting.length > 0 && (
        <p className="text-body-3">
          These are on this phone. Whether they are on a lifter&apos;s record can&apos;t be told
          here: to check and save them, use &ldquo;Send today&apos;s plan from Strength
          instead&rdquo; above.
        </p>
      )}
      {waiting.map((waitingWorkout) => {
        const { session, finishedWorkout } = waitingWorkout
        const id = FinishedWorkout.idOf(finishedWorkout)
        const isRemovedNow = isRemoved(id)
        return (
          <article
            key={`${id.sessionId}-${id.lifterIndex}`}
            className={styles['finished-workouts-on-phone__workout']}
          >
            <h3 className="text-heading-1">
              {session.lifters[finishedWorkout.lifterIndex]?.name ?? ''},{' '}
              {dayTextOf(finishedWorkout)}
            </h3>
            {isRemovedNow && (
              <p className="text-body-3" role="status">
                Will be removed from this phone when you press &ldquo;{DONE_LABEL}&rdquo;.
                &ldquo;Save to watch&rdquo; keeps it on the phone.
              </p>
            )}
            <RepsTable exerciseSets={exerciseSetsOf(waitingWorkout, Option.none())} />
            <button
              type="button"
              className="button-2"
              onClick={() => {
                setRemoved((before) =>
                  isRemovedNow
                    ? before.filter((removedId) => !FinishedWorkout.hasId(removedId, id))
                    : [...before, id]
                )
              }}
            >
              {isRemovedNow ? 'Keep on this phone' : 'Remove from this phone'}
            </button>
          </article>
        )
      })}
      {removed.length > 0 && (
        <button
          type="button"
          className={cn('button-2', styles['finished-workouts-on-phone__done'])}
          onClick={() => {
            navigate(
              ReturnTarget.handoffUrl(returnTarget, PhoneSettings.toWrittenResponse(removed))
            )
          }}
        >
          {DONE_LABEL}
        </button>
      )}
    </section>
  )
}

export { FinishedWorkoutsOnPhone, type FinishedWorkoutsOnPhoneProps }
