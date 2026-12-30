import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { LoadingLine } from '@wildflowerhealthio/smart-app-react'
import { FinishedWorkout, PhoneSettings } from '@wildflowerhealthio/watch-lifts-core-js'
import { useState, type JSX } from 'react'

import type { ChosenLiftersStore } from './chosen-lifters-store.ts'
import { LifterChoice } from './lifter-choice.tsx'
import { PageAction } from './page-action.tsx'
import { useWaitingWorkoutWrites } from './use-waiting-workout-writes.ts'
import { WaitingWorkoutArticle } from './waiting-workout-article.tsx'
import { isOnRecord, isUnsaved } from './write-waiting-workouts.ts'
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
 * The page's work once signed in: the finished workouts waiting on the phone,
 * checked by their lifters and saved to their records, then the next session
 * to choose and send.
 *
 * @remarks
 * Nothing is written as the page opens: each workout the record plans waits,
 * its sets open to check, for its own save. The next session is offered only
 * once every check has settled and every such workout is saved: the workout
 * due follows from them. The phone learns what was written from the
 * hand-back alone, with a session or, by "Done", without one. A page closed
 * without either leaves the workouts waiting there, and the next visit finds
 * those saved on the record and says so.
 *
 * A workout that is not saved comes before any an earlier visit saved, so the
 * screen the page opens on shows it. The page's main button is the one that
 * finishes with these workouts, while there is one: the first save while any
 * is unsaved, "Try again" while a check failed, else "Done", since a workout
 * just saved is followed by going home and not by the next one. Otherwise it
 * is the send. When a check or a save broke without an outcome none is:
 * whether that workout is saved is not known.
 */
const SignedInSession = ({
  waitingWorkouts: { waiting, undecodable },
  returnTarget,
  chosenLifters,
  navigate,
}: SignedInSessionProps): JSX.Element => {
  const { writes, isChecking, error, retry, isRetrying, isSaving, isSavingAny, save } =
    useWaitingWorkoutWrites(waiting)
  const [removed, setRemoved] = useState<ReadonlyArray<FinishedWorkout.Id>>([])
  const isRemoved = (id: FinishedWorkout.Id): boolean =>
    removed.some((removedId) => FinishedWorkout.hasId(removedId, id))
  const onRecord = writes
    .filter(({ workoutWrite }) => isOnRecord(workoutWrite))
    .map(({ waiting: { finishedWorkout } }) => finishedWorkout)
  // Only a refused workout can be removed: a retry may since have found it
  // failed instead, and it is then still to be written.
  const refusedAndRemoved = writes
    .filter(({ workoutWrite }) => workoutWrite._tag === 'Refused')
    .map(({ waiting: { finishedWorkout } }) => finishedWorkout)
    .filter(isRemoved)
  const doneWith = [...onRecord, ...refusedAndRemoved]
  const canHandBackNow = doneWith.length > 0
  const hasFailed = writes.some(({ workoutWrite }) => workoutWrite._tag === 'Failed')
  const unsavedCount = writes.filter(({ workoutWrite }) => isUnsaved(workoutWrite)).length
  const firstToSave = writes.find(({ workoutWrite }) => workoutWrite._tag === 'Unsaved')

  return (
    <>
      {(waiting.length > 0 || undecodable.length > 0) && (
        <section className={styles['signed-in-session__waiting']} aria-label="Finished workouts">
          <h2 className="text-heading-2">Finished workouts</h2>
          {undecodable.length > 0 && (
            <ErrorBanner error="Some finished workouts on this phone could not be read, so they were not saved. They are still on the phone." />
          )}
          {error !== null && <ErrorBanner error={error} />}
          {isChecking && <LoadingLine subject="finished workouts" />}
          {!isChecking &&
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
                  isSaving={isSaving(id)}
                  isSaveMain={error === null && firstToSave === waitingWorkoutWrite}
                  save={(submission) => save(waitingWorkoutWrite.waiting, submission)}
                />
              )
            })}
          {!isChecking && hasFailed && unsavedCount === 0 && (
            <p className="text-body-3" role="status">
              Until it is saved, the session offered below may be the workout already done.
            </p>
          )}
          {!isChecking && hasFailed && (
            <PageAction isMain={unsavedCount === 0} disabled={isRetrying} onClick={retry}>
              {isRetrying ? 'Checking again…' : 'Try again'}
            </PageAction>
          )}
          {!isChecking && canHandBackNow && (
            <PageAction
              isMain={!hasFailed && error === null && unsavedCount === 0}
              // Leaving the page could cut a save off before it reaches the server.
              disabled={isSavingAny}
              onClick={() => {
                navigate(
                  ReturnTarget.handoffUrl(returnTarget, PhoneSettings.toWrittenResponse(doneWith))
                )
              }}
            >
              Done
            </PageAction>
          )}
        </section>
      )}
      {/* While a failed check runs again, what it finds may change the workout due. */}
      {!isChecking && !isRetrying && (
        <LifterChoice
          chosenLifters={chosenLifters}
          unsavedCount={unsavedCount}
          isSendMain={!hasFailed && !canHandBackNow && error === null}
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
