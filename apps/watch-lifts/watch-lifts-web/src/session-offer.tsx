import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import type { Session, WorkoutDue } from '@wildflowerhealthio/watch-lifts-core-js'
import type { Array as Arr } from 'effect'
import type { JSX } from 'react'

import { notOneSessionMessage } from './not-one-session-message.ts'
import { PageAction } from './page-action.tsx'
import { SessionTable } from './session-table.tsx'
import styles from './session-offer.module.css'

/** Props for {@link SessionOffer}. */
interface SessionOfferProps {
  /** Whose workouts due the session is made of. */
  readonly lifters: Arr.NonEmptyReadonlyArray<WorkoutDue.PlannedLifter>
  /**
   * Whether that is everyone chosen, a lifter chosen last time and left out
   * included, so the page need not say whose it is.
   */
  readonly isOfEveryLifter: boolean
  /** The session `lifters` make, or why the watch does not take it. */
  readonly session: Session.OfRecords | Session.NotOneSession
  /** Whether sending it is the page's main action. */
  readonly isSendMain: boolean
  readonly sendSession: (session: Session.OfRecords) => void
}

/** One session that could be sent, over its send; or why it can't be, and no send. */
const SessionOffer = ({
  lifters,
  isOfEveryLifter,
  session,
  isSendMain,
  sendSession,
}: SessionOfferProps): JSX.Element => {
  /** Lifters by the names the page lists them by: `Ruth Ito`, `Ruth Ito and Chloe Ito`. */
  const displayNames = lifters.map(({ patient }) => patient.displayName).join(' and ')
  return (
    <article className={styles['session-offer']}>
      <h2 className="text-heading-2">
        {isOfEveryLifter ? 'Next workout' : displayNames}: day {lifters[0].dayLabel}
      </h2>
      {'kind' in session ? (
        <ErrorBanner error={notOneSessionMessage(session, lifters)} />
      ) : (
        <>
          <SessionTable session={session} />
          <PageAction
            isMain={isSendMain}
            onClick={(): void => {
              sendSession(session)
            }}
          >
            {isOfEveryLifter ? 'Send to watch' : `Send ${displayNames}'s workout only`}
          </PageAction>
        </>
      )}
    </article>
  )
}

export { SessionOffer, type SessionOfferProps }
