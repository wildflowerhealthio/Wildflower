import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Either } from 'effect'
import { useState, type JSX } from 'react'

import type { ChosenLiftersStore } from './chosen-lifters-store.ts'
import type { OpenedPageStore } from './opened-page-store.ts'
import { SignedInSession } from './signed-in-session.tsx'
import styles from './session-page.module.css'

/** Why the page will not hand a session off to a foreign `return_to`, in the user's terms. */
const FOREIGN_RETURN_TARGET_MESSAGE =
  'This page was opened with a return address that is not the Pebble app, so it will ' +
  "not send a workout there. Open it again from the watchapp's settings."

/** What the page reads and keeps outside itself, and how it leaves. */
interface PageServices {
  /** Where `main.tsx` kept what the page was opened with. */
  readonly openedPage: OpenedPageStore
  /** The lifters last chosen on this device. */
  readonly chosenLifters: ChosenLiftersStore
  /** Leaves the page for the hand-off URL. */
  readonly navigate: (url: string) => void
}

/**
 * The page the Pebble phone app shows once the user has signed in: the
 * finished workouts written to the lifters' records, who is lifting next and
 * the session their workouts due make ({@link SignedInSession}) — or, when the
 * page was opened with a `return_to` that is not the Pebble app, a refusal,
 * with nothing written and no send.
 */
const SessionPage = ({ openedPage, chosenLifters, navigate }: PageServices): JSX.Element => {
  const [{ returnTarget, waitingWorkouts }] = useState(() => openedPage.recall())
  return (
    <>
      <header className={styles['session-page__header']}>
        <h1 className="text-heading-3">WatchLifts</h1>
        <p className={cn(styles['session-page__subtitle'], 'text-body-3')}>
          Choose who is lifting, then send today&apos;s session to the watch.
        </p>
      </header>

      {Either.match(returnTarget, {
        // oxlint-disable-next-line react/no-unstable-nested-components
        onLeft: () => <ErrorBanner error={FOREIGN_RETURN_TARGET_MESSAGE} />,
        // oxlint-disable-next-line react/no-unstable-nested-components
        onRight: (target) => (
          <SignedInSession
            waitingWorkouts={waitingWorkouts}
            returnTarget={target}
            chosenLifters={chosenLifters}
            navigate={navigate}
          />
        ),
      })}
    </>
  )
}

export { SessionPage, type PageServices }
