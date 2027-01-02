import type { SmartRuntime } from '@wildflowerhealthio/fhir-r4-react/smart'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { SmartAppRoot } from '@wildflowerhealthio/smart-app-react'
import { useState, type JSX } from 'react'

import { App } from './app.tsx'
import { smartAppTelemetry, smartRegistration } from './config.ts'
import type { PageServices } from './session-page.tsx'
import { WeightsPage } from './weights-page.tsx'
import styles from './app-root.module.css'

/** The app's in-browser demo, loaded with its FHIR server only when it is opened. */
const openDemo = async (): Promise<SmartRuntime> => {
  const { openPublishedDemo } =
    await import('@wildflowerhealthio/synthetic-data-published-snapshot/open-demo')
  return openPublishedDemo()
}

/** Props for {@link AppRoot}. */
interface AppRootProps {
  /** What the page was opened with, and how it leaves. */
  readonly page: PageServices
  /**
   * The query string the page arrived with; see `SmartAppRoot`. Defaults to
   * the live URL's; tests pass one.
   */
  readonly search?: string
}

/**
 * The root of `watch-lifts-web`: the shared `SmartAppRoot` around `App`, and
 * the weights table one press away.
 *
 * @remarks
 * A bare visit is the SMART sign-in (the landing page and `ConnectMenu`); the
 * OAuth callback is the session page. The weights table is the page's other
 * way to send the watch a session, for a lifter who is not signing in: a line
 * above the shell swaps the two. The shell stays mounted, hidden, under the table,
 * because it reads the sign-in's return out of the URL once, on mount: a
 * second mount would find a bare visit and show the connect menu again.
 *
 * The switch waits while a save is under way on the signed-in page: the
 * table hands back and leaves, which could cut the save off before it
 * reaches the server.
 *
 * Its telemetry goes to the app's own Sentry project (`smartAppTelemetry`),
 * and only once the visitor consents to it.
 */
function AppRoot({ page, search }: AppRootProps): JSX.Element {
  const [typingWeights, setTypingWeights] = useState(false)
  const [isSaveUnderWay, setIsSaveUnderWay] = useState(false)
  return (
    <>
      {isSaveUnderWay && (
        <p className={cn(styles['app-root__switch'], 'text-body-3')} role="status">
          A workout is being saved. Typing the weights waits until it is done.
        </p>
      )}
      <p className={styles['app-root__switch']}>
        <button
          type="button"
          className={styles['app-root__switch-button']}
          disabled={isSaveUnderWay}
          onClick={(): void => {
            setTypingWeights((typing) => !typing)
          }}
        >
          {typingWeights ? "Send today's plan from Strength instead" : 'Type the weights instead'}
        </button>
      </p>
      {typingWeights && <WeightsPage {...page.openedPage.recall()} navigate={page.navigate} />}
      <div hidden={typingWeights}>
        <SmartAppRoot
          app="watchLifts"
          registration={smartRegistration}
          telemetry={smartAppTelemetry}
          search={search}
          openDemo={openDemo}
        >
          <App page={page} onSaveUnderWayChange={setIsSaveUnderWay} />
        </SmartAppRoot>
      </div>
    </>
  )
}

export { AppRoot, type AppRootProps }
