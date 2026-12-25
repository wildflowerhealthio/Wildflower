import type { ReturnTargetStore } from '@wildflowerhealthio/pebble-configuration'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Either } from 'effect'
import type { JSX } from 'react'

import type { ChosenLiftersStore } from './chosen-lifters-store.ts'
import { LifterChoice } from './lifter-choice.tsx'
import type { OpenedWeightsStore } from './opened-weights-store.ts'
import styles from './session-page.module.css'

/** Why the page will not hand a session off to a foreign `return_to`, in the user's terms. */
const FOREIGN_RETURN_TARGET_MESSAGE =
  'This page was opened with a return address that is not the Pebble app, so it will ' +
  "not send a workout there. Open it again from the watchapp's settings."

/** What the page was opened with, kept across the sign-in, and how it leaves. */
interface PageInputs {
  /** Where `main.tsx` kept the Pebble phone app's `return_to`. */
  readonly returnTargets: ReturnTargetStore.Store
  /** Where `main.tsx` kept the weights the page was opened with. */
  readonly openedWeights: OpenedWeightsStore
  /** The lifters last chosen on this device. */
  readonly chosenLifters: ChosenLiftersStore
  /** Leaves the page for the hand-off URL. */
  readonly navigate: (url: string) => void
}

/**
 * The page the Pebble phone app shows once the user has signed in: who is
 * lifting, the workout due on each lifter's record, and the send that hands
 * the session to the watch — or, when the page was opened with a `return_to`
 * that is not the Pebble app, a refusal and no send.
 */
const SessionPage = ({
  returnTargets,
  openedWeights,
  chosenLifters,
  navigate,
}: PageInputs): JSX.Element => (
  <>
    <header className={styles['session-page__header']}>
      <h1 className="text-heading-3">WatchLifts</h1>
      <p className={cn(styles['session-page__subtitle'], 'text-body-3')}>
        Choose who is lifting, then send today&apos;s workout to the watch.
      </p>
    </header>

    {Either.match(returnTargets.recall(), {
      // oxlint-disable-next-line react/no-unstable-nested-components
      onLeft: () => <ErrorBanner error={FOREIGN_RETURN_TARGET_MESSAGE} />,
      // oxlint-disable-next-line react/no-unstable-nested-components
      onRight: (returnTarget) => (
        <LifterChoice
          returnTarget={returnTarget}
          openedWeights={openedWeights}
          chosenLifters={chosenLifters}
          navigate={navigate}
        />
      ),
    })}
  </>
)

export { SessionPage, type PageInputs }
