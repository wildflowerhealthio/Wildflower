import type { AppSectionId } from '@wildflowerhealthio/branding-core'
import { AppLandingPage } from '@wildflowerhealthio/branding-react'
import type { SmartRegistration } from '@wildflowerhealthio/fhir-r4-react/smart'
import { DEFAULT_SERVER_PRESET_GROUPS } from '@wildflowerhealthio/smart-app-core'
import { CrashReportingBoundary } from '@wildflowerhealthio/telemetry-react'
import { Option } from 'effect'
import type { JSX } from 'react'

import { ConnectMenu } from './connect-menu.tsx'
import { ConsentStatusControl } from './consent-status-control.tsx'
import { IN_PROCESS_SERVER_PRESET_GROUPS } from './in-process-servers.ts'

/**
 * The standalone page, `branding-react`'s `AppLandingPage`: the app's
 * introduction beside the `ConnectMenu`, in an error boundary that reports
 * what it catches, showing `launchFailure` as its `arrivalProblem`, and the
 * telemetry status control above the footer. The servers inside the page come
 * first among the servers to pick.
 */
function ConnectMenuPage({
  app,
  registration,
  telemetryApp,
  redirectUri,
  launchFailure,
}: {
  /** Which app this is: picks the `AppLanding` introduction. */
  readonly app: AppSectionId
  /** The app's SMART registration, which a pick signs in as. */
  readonly registration: SmartRegistration
  /** The app's id, which a crash report carries. */
  readonly telemetryApp: string
  /** The app root, which the connect menu's sign-in comes back to. */
  readonly redirectUri: string
  /** The launch failure the page arrived with, if it arrived with one. */
  readonly launchFailure: Option.Option<Error>
}): JSX.Element {
  return (
    <AppLandingPage app={app} aboveFooter={<ConsentStatusControl />}>
      <CrashReportingBoundary extraContext={{ app: telemetryApp }} headingLevel={2}>
        <ConnectMenu
          target="fhir-r4"
          clientId={registration.clientId}
          scope={registration.scope}
          redirectUri={redirectUri}
          presetGroups={[...IN_PROCESS_SERVER_PRESET_GROUPS, ...DEFAULT_SERVER_PRESET_GROUPS]}
          arrivalProblem={Option.getOrUndefined(launchFailure)}
        />
      </CrashReportingBoundary>
    </AppLandingPage>
  )
}

export { ConnectMenuPage }
