import { useQueries } from '@tanstack/react-query'
import { sectionUrl } from '@wildflowerhealthio/branding-core'
import { useRunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import { ErrorBanner, PartialBanner } from '@wildflowerhealthio/react-tundraish'
import { LoadingLine, ReadFailureLine } from '@wildflowerhealthio/smart-app-react'
import { readTrainingRecord, type TrainingRecord } from '@wildflowerhealthio/strength-record'
import { PhoneSettings, type Session, WorkoutDue } from '@wildflowerhealthio/watch-lifts-core-js'
import { Match } from 'effect'
import { useState, type JSX } from 'react'

import { LifterWithoutWorkout } from './lifter-without-workout.tsx'
import { notOneSessionMessage } from './not-one-session-message.ts'
import { mintSessionId } from './session-id.ts'
import { SessionTable } from './session-table.tsx'
import styles from './session-to-send.module.css'

/** How many resources of a lifter's record a read found but could not use. */
const unreadableCountOf = ({ unreadable }: TrainingRecord): number =>
  unreadable.trainingPlanDefinitions +
  unreadable.exerciseRequests +
  unreadable.workoutProcedures +
  unreadable.exerciseSetObservations

/** Lifters by the names the page lists them by: `Ruth Ito`, `Ruth Ito and Chloe Ito`. */
const displayNamesOf = (lifters: ReadonlyArray<WorkoutDue.PlannedLifter>): string =>
  lifters.map(({ patient }) => patient.displayName).join(' and ')

/** Props for {@link SessionToSend}. */
interface SessionToSendProps {
  /** The lifters chosen, in the order chosen. */
  readonly patients: ReadonlyArray<WorkoutDue.Patient>
  /** Where a send hands the session back to. */
  readonly returnTarget: ReturnTarget.Type
  /** Leaves the page for the hand-off URL. */
  readonly navigate: (url: string) => void
}

/**
 * The session the chosen lifters make: each lifter's workout due, read from
 * their training record as Strength reads it, made into the session the
 * watch takes (`WorkoutDue.toSession`); what cannot be sent and why; and a
 * send for each session that can be.
 *
 * @remarks
 * Nothing is offered until every chosen lifter's record has been read: a
 * session is the lifters together. Two lifters due different days are each
 * offered alone, never one's day for both: the day due is each record's own,
 * and sending another would have the watch take a workout that record does
 * not expect next.
 *
 * A send hands back `PhoneSettings.toSessionResponse`: the session whole,
 * with each lifter's Patient and each planned exercise's `ExerciseRequest`,
 * which the watchapp's PebbleKit JS keeps on the phone and sends the watch
 * without. Every send is a new session to the watch, under a new id.
 */
const SessionToSend = ({
  patients,
  returnTarget,
  navigate,
}: SessionToSendProps): JSX.Element | null => {
  const runSmart = useRunSmart()
  const trainingRecordReads = useQueries({
    queries: patients.map(({ patientId }) => ({
      queryKey: ['watch-lifts', 'training-record', patientId],
      queryFn: () => runSmart(readTrainingRecord(patientId)),
    })),
  })
  const [sessionId, setSessionId] = useState(mintSessionId)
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
  const everyRecordIsRead = readLifters.length === patients.length
  const workoutsDue = readLifters.map(({ workoutDue }) => workoutDue)
  const offers = (everyRecordIsRead ? WorkoutDue.liftersOfEachSession(workoutsDue) : []).map(
    (lifters) => ({
      lifters,
      isOfEveryLifter: lifters.length === patients.length,
      session: WorkoutDue.toSession(lifters, sessionId),
    })
  )

  const send = (session: Session.OfRecords): void => {
    navigate(ReturnTarget.handoffUrl(returnTarget, PhoneSettings.toSessionResponse(session)))
    setSessionId(mintSessionId())
  }

  return (
    <section className={styles['session-to-send']} aria-label="Today's session">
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
      {readLifters.map(
        ({ patient, trainingRecord }) =>
          unreadableCountOf(trainingRecord) > 0 && (
            <PartialBanner key={patient.patientId}>
              Some of {patient.displayName}&apos;s training could not be read and is left out, so
              this workout may not be the one due. Check it in{' '}
              <a href={sectionUrl('strength')}>Strength</a>.
            </PartialBanner>
          )
      )}
      {everyRecordIsRead &&
        workoutsDue.map((workoutDue) =>
          workoutDue._tag === 'Planned' ? null : (
            <LifterWithoutWorkout key={workoutDue.patient.patientId} workoutDue={workoutDue} />
          )
        )}
      {offers.map(({ lifters, session }) => (
        <article
          key={lifters.map(({ patient }) => patient.patientId).join('/')}
          className={styles['session-to-send__session']}
        >
          <h2 className="text-heading-2">
            {displayNamesOf(lifters)}: day {lifters[0].dayLabel}
          </h2>
          {'kind' in session ? (
            <ErrorBanner error={notOneSessionMessage(session, lifters)} />
          ) : (
            <SessionTable session={session} />
          )}
        </article>
      ))}
      {everyRecordIsRead && WorkoutDue.areDueDifferentWorkouts(workoutsDue) && (
        <p className="text-body-3" role="status">
          These lifters are due different days, and the watch takes one workout for the bar. Send
          one lifter&apos;s workout, or enter the workout that was missed in{' '}
          <a href={sectionUrl('strength')}>Strength</a> so both are due the same day.
        </p>
      )}
      {offers.some(({ session }) => !('kind' in session)) && (
        <div className={styles['session-to-send__actions']}>
          {offers.map(({ lifters, isOfEveryLifter, session }) =>
            'kind' in session ? null : (
              <button
                key={lifters.map(({ patient }) => patient.patientId).join('/')}
                type="button"
                className="button-2"
                onClick={(): void => {
                  send(session)
                }}
              >
                {isOfEveryLifter
                  ? 'Send to watch'
                  : `Send ${displayNamesOf(lifters)}'s workout only`}
              </button>
            )
          )}
        </div>
      )}
    </section>
  )
}

export { SessionToSend, type SessionToSendProps }
