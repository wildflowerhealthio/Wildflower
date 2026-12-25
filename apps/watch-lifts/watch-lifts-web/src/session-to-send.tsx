import { useQueries } from '@tanstack/react-query'
import { sectionUrl } from '@wildflowerhealthio/branding-core'
import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import { PartialBanner } from '@wildflowerhealthio/react-tundraish'
import { LoadingLine, ReadFailureLine } from '@wildflowerhealthio/smart-app-react'
import { readTrainingRecord, type TrainingRecord } from '@wildflowerhealthio/strength-record'
import {
  type LiftingSession,
  SessionHandoff,
  WorkoutDue,
} from '@wildflowerhealthio/watch-lifts-core-js'
import { Match } from 'effect'
import type { JSX } from 'react'

import { LifterWorkout } from './lifter-workout.tsx'
import type { OpenedWeightsStore } from './opened-weights-store.ts'
import styles from './session-to-send.module.css'

/** How many resources of a lifter's record a read found but could not use. */
const unreadableCountOf = ({ unreadable }: TrainingRecord): number =>
  unreadable.trainingPlanDefinitions +
  unreadable.exerciseRequests +
  unreadable.workoutProcedures +
  unreadable.exerciseSetObservations

/** The names of a session's lifters, as a send button says them: `Ruth`, `Ruth and Chloe`. */
const lifterNamesOf = (session: LiftingSession.Type): string =>
  session.lifters.map(({ displayName }) => displayName).join(' and ')

/** Props for {@link SessionToSend}. */
interface SessionToSendProps {
  /** The lifters chosen, in the order chosen. */
  readonly patients: readonly LiftingSession.Patient[]
  /** Where a send hands the session back to. */
  readonly returnTarget: ReturnTarget.Type
  /** Where `main.tsx` kept the weights the page was opened with. */
  readonly openedWeights: OpenedWeightsStore
  /** Leaves the page for the hand-off URL. */
  readonly navigate: (url: string) => void
}

/**
 * The session the chosen lifters make: each lifter's workout due, read from
 * their training record as Strength reads it, what cannot be sent and why,
 * and a send for each session that can be (`WorkoutDue.sessionsOf`).
 *
 * @remarks
 * Nothing is offered until every chosen lifter's record has been read: a
 * session is the lifters together. Two lifters due different workouts are
 * each offered alone, never one's day for both: the day due is each record's
 * own, and sending another would have the watch log a workout that record
 * does not expect next.
 *
 * A send hands back `SessionHandoff.toJson`: the weights the page was opened
 * with, which the watch takes today, with the session beside them.
 */
const SessionToSend = ({
  patients,
  returnTarget,
  openedWeights,
  navigate,
}: SessionToSendProps): JSX.Element | null => {
  const runSmart = useRunSmart()
  const trainingRecordReads = useQueries({
    queries: patients.map(({ patientId }) => ({
      queryKey: ['watch-lifts', 'training-record', patientId],
      queryFn: () => runSmart(readTrainingRecord(patientId)),
    })),
  })
  if (patients.length === 0) return null

  const lifterReads = patients.map((patient, index) => ({
    patient,
    trainingRecordRead: trainingRecordReads[index],
  }))
  const readLifters = lifterReads.flatMap(({ patient, trainingRecordRead }) =>
    trainingRecordRead?.data === undefined
      ? []
      : [
          {
            patient,
            trainingRecord: trainingRecordRead.data,
            workoutDue: WorkoutDue.make(patient, trainingRecordRead.data.current),
          },
        ]
  )
  const workoutsDue = readLifters.map(({ workoutDue }) => workoutDue)
  const sessions = readLifters.length === patients.length ? WorkoutDue.sessionsOf(workoutsDue) : []

  const send = (session: LiftingSession.Type): void => {
    navigate(
      ReturnTarget.handoffUrl(
        returnTarget,
        SessionHandoff.toJson({ ...openedWeights.recall(), session })
      )
    )
  }

  return (
    <section className={styles['session-to-send']} aria-label="Today's workout">
      {lifterReads.map(({ patient, trainingRecordRead }) =>
        Match.value(trainingRecordRead).pipe(
          Match.when({ isError: true }, ({ error }) => (
            <ReadFailureLine
              key={patient.patientId}
              subject={`${patient.displayName}'s training`}
              error={error}
            />
          )),
          Match.when({ isPending: true }, () => (
            <LoadingLine key={patient.patientId} subject={`${patient.displayName}'s training`} />
          )),
          Match.orElse(() => null)
        )
      )}
      {readLifters.map(({ patient, trainingRecord, workoutDue }) => (
        <div key={patient.patientId} className={styles['session-to-send__lifter']}>
          {unreadableCountOf(trainingRecord) > 0 && (
            <PartialBanner>
              Some of {patient.displayName}&apos;s training could not be read and is left out, so
              this workout may not be the one due. Check it in{' '}
              <a href={sectionUrl('strength')}>Strength</a>.
            </PartialBanner>
          )}
          <LifterWorkout workoutDue={workoutDue} />
        </div>
      ))}
      {readLifters.length === patients.length &&
        WorkoutDue.areDueDifferentWorkouts(workoutsDue) && (
          <p className="text-body-3" role="status">
            These lifters are due different workouts, and the watch takes one workout for the bar.
            Send one lifter&apos;s workout, or log the workout that was missed in{' '}
            <a href={sectionUrl('strength')}>Strength</a> so both are due the same one.
          </p>
        )}
      {sessions.length > 0 && (
        <div className={styles['session-to-send__actions']}>
          {sessions.map((session) => (
            <button
              key={session.lifters.map(({ patientId }) => patientId).join('/')}
              type="button"
              className="button-2"
              onClick={(): void => {
                send(session)
              }}
            >
              {session.lifters.length === patients.length
                ? 'Send to watch'
                : `Send ${lifterNamesOf(session)}'s workout only`}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

export { SessionToSend, type SessionToSendProps }
