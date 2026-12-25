import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { LoadingLine } from '@wildflowerhealthio/smart-app-react'
import { FinishedWorkout, PhoneSettings } from '@wildflowerhealthio/watch-lifts-core-js'
import { useState, type JSX } from 'react'

import type { ChosenLiftersStore } from './chosen-lifters-store.ts'
import { LifterChoice } from './lifter-choice.tsx'
import { useWaitingWorkoutWrites } from './use-waiting-workout-writes.ts'
import { WaitingWorkoutArticle } from './waiting-workout-article.tsx'
import styles from './signed-in-session.module.css'

/** Props for {@link SignedInSession}. */
interface SignedInSessionProps {
  /** The finished workouts waiting on the phone. */
  readonly waitingWorkouts: FinishedWorkout.DecodedWaiting
  /** Where the page hands back to. */
  readonly returnTarget: ReturnTarget.Type
  /** The lifters last chosen on this device. */
  readonly chosenLifters: ChosenLiftersStore
  /** Leaves the page for the hand-off URL. */
  readonly navigate: (url: string) => void
}

/**
 * The page's work once signed in: the finished workouts waiting on the phone
 * written to the lifters' records, then the next session to choose and send.
 *
 * @remarks
 * The next session is offered only once every write has settled: the workout
 * due follows from the ones just written. The phone learns what was written
 * from the hand-back alone, with a session or, by "Done", without one. A page
 * closed without either leaves the workouts waiting there, and the next visit
 * finds them on the record and says so.
 */
const SignedInSession = ({
  waitingWorkouts: { waiting, undecodable },
  returnTarget,
  chosenLifters,
  navigate,
}: SignedInSessionProps): JSX.Element => {
  const { writes, isWriting, error, retry } = useWaitingWorkoutWrites(waiting)
  const [removed, setRemoved] = useState<ReadonlyArray<FinishedWorkout.Id>>([])
  const isRemoved = (id: FinishedWorkout.Id): boolean =>
    removed.some((removedId) => FinishedWorkout.hasId(removedId, id))
  const onRecord = writes
    .filter(
      ({ workoutWrite }) =>
        workoutWrite._tag === 'Written' || workoutWrite._tag === 'AlreadyWritten'
    )
    .map(({ waiting: { finishedWorkout } }) => finishedWorkout)
  // Only a refused workout can be removed: a retry may since have found it
  // failed instead, and it is then still to be written.
  const refusedAndRemoved = writes
    .filter(({ workoutWrite }) => workoutWrite._tag === 'Refused')
    .map(({ waiting: { finishedWorkout } }) => finishedWorkout)
    .filter(isRemoved)
  const doneWith = [...onRecord, ...refusedAndRemoved]
  const hasFailed = writes.some(({ workoutWrite }) => workoutWrite._tag === 'Failed')

  return (
    <>
      {(waiting.length > 0 || undecodable.length > 0) && (
        <section className={styles['signed-in-session__waiting']} aria-label="Finished workouts">
          <h2 className="text-heading-2">Finished workouts</h2>
          {undecodable.length > 0 && (
            <ErrorBanner error="Some finished workouts on this phone could not be read, so they were not saved. They are still on the phone." />
          )}
          {error !== null && <ErrorBanner error={error} />}
          {isWriting && <LoadingLine subject="finished workouts" />}
          {!isWriting &&
            writes.map((waitingWorkoutWrite) => {
              const id = FinishedWorkout.idOf(waitingWorkoutWrite.waiting.finishedWorkout)
              return (
                <WaitingWorkoutArticle
                  key={`${id.sessionId}-${id.lifterIndex}`}
                  waitingWorkoutWrite={waitingWorkoutWrite}
                  isRemoved={isRemoved(id)}
                  onRemovedChange={(isNowRemoved) => {
                    setRemoved((before) =>
                      isNowRemoved
                        ? [...before, id]
                        : before.filter((removedId) => !FinishedWorkout.hasId(removedId, id))
                    )
                  }}
                />
              )
            })}
          {!isWriting && hasFailed && (
            <p className="text-body-3" role="status">
              Until it is saved, the session offered below may be the workout already done.
            </p>
          )}
          {!isWriting && (
            <div className={styles['signed-in-session__actions']}>
              {hasFailed && (
                <button type="button" className="button-2" onClick={retry}>
                  Try saving again
                </button>
              )}
              {doneWith.length > 0 && (
                <button
                  type="button"
                  className="button-2"
                  onClick={() => {
                    navigate(
                      ReturnTarget.handoffUrl(
                        returnTarget,
                        PhoneSettings.toWrittenResponse(doneWith)
                      )
                    )
                  }}
                >
                  Done
                </button>
              )}
            </div>
          )}
        </section>
      )}
      {!isWriting && (
        <LifterChoice
          chosenLifters={chosenLifters}
          sendSession={(session) => {
            navigate(
              ReturnTarget.handoffUrl(
                returnTarget,
                PhoneSettings.toSessionResponse(session, doneWith)
              )
            )
          }}
        />
      )}
    </>
  )
}

export { SignedInSession, type SignedInSessionProps }
