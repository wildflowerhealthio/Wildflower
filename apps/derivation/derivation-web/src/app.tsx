import { useQueryClient } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { buildSmartRouterContext, type SmartRuntime } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  LoadingLine,
  type SmartAppPage,
  SmartHandshakeGate,
} from '@wildflowerhealthio/smart-app-react'
import { type JSX, useState } from 'react'

import { AppTitle } from './app-title.tsx'
import { buildRouter } from './router.ts'
import styles from './app.module.css'

/** Props for {@link App}. */
interface AppProps {
  /** The page the app's router runs over. */
  readonly page: SmartAppPage
}

/** Props for {@link DerivationRouter}. */
type DerivationRouterProps = AppProps & {
  /** The runtime the completed SMART handshake built, which every read and write runs on. */
  readonly runtime: SmartRuntime
}

/**
 * The app's router, built once, on mount, from the URL as it is then.
 *
 * @remarks
 * Mounted under `smart-app-react`'s `SmartHandshakeGate`, so never before the
 * handshake is done with the callback URL. Its context is fixed for the
 * visit: the page's query cache and the one runtime the handshake builds.
 * Whose record the page shows is the path, so a patient change is a
 * navigation and the router lives as long as the page.
 */
function DerivationRouter({ page, runtime }: DerivationRouterProps): JSX.Element {
  const queryClient = useQueryClient()
  const [router] = useState(() => buildRouter(page, buildSmartRouterContext(runtime, queryClient)))
  return <RouterProvider router={router} />
}

/**
 * The redirect-target app: completes the SMART handshake and then hands the
 * page to its router: the patient picker at `/patients`, one patient's rules
 * under `/patients/$patientId`, a rule's days under
 * `/patients/$patientId/rules/$rule` and one day's values under
 * `/patients/$patientId/rules/$rule/$day`, and every patient's at `/rules`.
 * The callback lands on `/`, which opens the route the launch started on,
 * else its patient's rules, else the picker.
 */
const App = ({ page }: AppProps): JSX.Element => (
  <main className={styles['app']}>
    <SmartHandshakeGate
      connecting={
        <>
          <AppTitle />
          <LoadingLine />
        </>
      }
    >
      {(runtime) => <DerivationRouter page={page} runtime={runtime} />}
    </SmartHandshakeGate>
  </main>
)

export { App, type AppProps, DerivationRouter, type DerivationRouterProps }
