import { type SmartAppPage, SmartAppRoot } from '@wildflowerhealthio/smart-app-react'
import type { JSX } from 'react'

import { App } from './app.tsx'
import { smartAppTelemetry, smartRegistration } from './config.ts'

/**
 * Derivation's root: the shared `SmartAppRoot` around `App`, which completes
 * the SMART handshake and hands the page to its router.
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
      app="derivation"
      registration={smartRegistration}
      telemetry={smartAppTelemetry}
      basepath={page.basepath}
      search={search}
    >
      <App page={page} />
    </SmartAppRoot>
  )
}

export { AppRoot }
