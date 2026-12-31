import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import { FinishedWorkout, PhoneSettings } from '@wildflowerhealthio/watch-lifts-core-js'
import { Option } from 'effect'
import { useState, type JSX } from 'react'

import { dayTextOf } from './day-text.ts'
import { exerciseSetsOf } from './exercise-sets.ts'
import { PageAction } from './page-action.tsx'
import { RepsTable } from './waiting-workout-article.tsx'
import styles from './finished-workouts-on-phone.module.css'

/** Props for {@link FinishedWorkoutsOnPhone}. */
interface FinishedWorkoutsOnPhoneProps {
  /** The finished workouts waiting on the phone that it could read. */
  readonly waiting: ReadonlyArray<FinishedWorkout.Waiting>
  /** Where "Done" hands back to. */
  readonly returnTarget: ReturnTarget.Type
  /** Leaves the page for the hand-off URL. */
  readonly navigate: (url: string) => void
}

/**
 * The finished workouts on the phone, for a lifter who is not signing in:
 * each one's reps as the watch sent them, to enter by hand, and "Remove from
 * this phone", which takes effect at "Done" and can be undone until then.
 * Nothing here is saved to a record; that needs a sign-in. Nothing when no
 * workout is waiting.
 */
const FinishedWorkoutsOnPhone = ({
  waiting,
  returnTarget,
  navigate,
}: FinishedWorkoutsOnPhoneProps): JSX.Element | null => {
  const [removed, setRemoved] = useState<ReadonlyArray<FinishedWorkout.Id>>([])
  const isRemoved = (id: FinishedWorkout.Id): boolean =>
    removed.some((removedId) => FinishedWorkout.hasId(removedId, id))
  if (waiting.length === 0) return null
  return (
    <section className={styles['finished-workouts-on-phone']} aria-label="Finished workouts">
      <h2 className="text-heading-2">Finished workouts</h2>
      <p className="text-body-3">
        Still on this phone, and not saved to anyone&apos;s record. To save them, use &ldquo;Send
        today&apos;s plan from Strength instead&rdquo; above.
      </p>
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
                Will be removed from this phone when you press Done.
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
        <PageAction
          isMain={false}
          onClick={() => {
            navigate(
              ReturnTarget.handoffUrl(returnTarget, PhoneSettings.toWrittenResponse(removed))
            )
          }}
        >
          Done
        </PageAction>
      )}
    </section>
  )
}

export { FinishedWorkoutsOnPhone, type FinishedWorkoutsOnPhoneProps }
