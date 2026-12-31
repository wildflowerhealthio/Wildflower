import { PageLoading } from '@wildflowerhealthio/react-tundraish'
import { SmartHandshakeGate } from '@wildflowerhealthio/smart-app-react'
import type { JSX } from 'react'

import { SessionPage, type PageServices } from './session-page.tsx'
import styles from './app.module.css'

/**
 * The redirect-target app: completes the SMART handshake, then mounts the
 * session page against the FHIR server it was granted a token for.
 *
 * @remarks
 * The exchange runs under `smart-app-react`'s `SmartHandshakeGate`, so it
 * fires exactly once — a bare effect double-POSTs the single-use
 * authorization code under `React.StrictMode`. A failed exchange is carried
 * back to the app root, which offers the connect menu again. The gate
 * provides the runtime every read on the page runs on (`useRunSmart`), so
 * the page needs no router.
 *
 * The page's only outbound traffic is the FHIR base the handshake named and,
 * once the visitor consents in `SmartAppRoot`'s dialog, Sentry.
 */
const App = ({
  page,
  onSaveUnderWayChange,
}: {
  readonly page: PageServices
  /** Told whether a save on the page is under way, each time that changes. */
  readonly onSaveUnderWayChange: (isSaveUnderWay: boolean) => void
}): JSX.Element => (
  <main className={styles['app']}>
    <SmartHandshakeGate connecting={<PageLoading message="Connecting…" />}>
      {() => <SessionPage {...page} onSaveUnderWayChange={onSaveUnderWayChange} />}
    </SmartHandshakeGate>
  </main>
)

export { App }
