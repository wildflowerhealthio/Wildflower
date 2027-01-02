import type { SmartRuntime } from '@wildflowerhealthio/fhir-r4-react/smart'
import { type SmartAppPage, SmartAppRoot } from '@wildflowerhealthio/smart-app-react'
import type { JSX } from 'react'

import { App } from './app.tsx'
import { smartAppTelemetry, smartRegistration } from './config.ts'

/** The app's in-browser demo, loaded with its FHIR server only when it is opened. */
const openDemo = async (): Promise<SmartRuntime> => {
  const { openPublishedDemo } =
    await import('@wildflowerhealthio/synthetic-data-published-snapshot/open-demo')
  return openPublishedDemo()
}

/**
 * The hybrid seam for `importer-web`: the shared `SmartAppRoot` around
 * `App`. `App` completes the SMART handshake as a query on the shell's one
 * `QueryClient`, then hands that same instance to its router context, so the
 * exchange and every app read/write share one cache.
 *
 * Its telemetry goes to the app's own Sentry project (`smartAppTelemetry`),
 * and only once the visitor consents to it.
 *
 * @param page - The page the app's router runs over, whose basepath is also
 *   the OAuth redirect target.
 * @param search - The query string the page arrived with; see `SmartAppRoot`.
 *   Defaults to the live URL's; tests pass one.
 */
function AppRoot({
  page,
  search,
}: {
  readonly page: SmartAppPage
  readonly search?: string
}): JSX.Element {
  return (
    <SmartAppRoot
      app="importer"
      registration={smartRegistration}
      telemetry={smartAppTelemetry}
      basepath={page.basepath}
      search={search}
      openDemo={openDemo}
    >
      <App page={page} />
    </SmartAppRoot>
  )
}

export { AppRoot }
