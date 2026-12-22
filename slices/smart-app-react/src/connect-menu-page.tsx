import type { AppSectionId } from '@wildflowerhealthio/branding-core'
import { AppLandingPage } from '@wildflowerhealthio/branding-react'
import {
  IN_PROCESS_BASE_URL,
  type SmartRegistration,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  DEFAULT_SERVER_PRESET_GROUPS,
  DEMO_GROUP_NAME,
  DEMO_GROUP_NOTICE,
  DEMO_PRESET_LABEL,
  type ServerPresetGroup,
} from '@wildflowerhealthio/smart-app-core'
import { CrashReportingBoundary } from '@wildflowerhealthio/telemetry-react'
import { Option } from 'effect'
import type { JSX } from 'react'

import { ConnectMenu } from './connect-menu.tsx'
import { ConsentStatusControl } from './consent-status-control.tsx'

/**
 * The app's in-browser demo as the menu offers it: a server like any other,
 * at the address of the one inside the page. Picking it signs in as a pick of
 * an open server does, and the root opens the demo for the connection that
 * comes back.
 */
const DEMO_SERVER_PRESET_GROUP: ServerPresetGroup = {
  name: DEMO_GROUP_NAME,
  address: IN_PROCESS_BASE_URL.href,
  notice: DEMO_GROUP_NOTICE,
  presets: [{ label: DEMO_PRESET_LABEL, url: IN_PROCESS_BASE_URL.href }],
}

/**
 * The standalone page, `branding-react`'s `AppLandingPage`: the app's
 * introduction beside the `ConnectMenu`, in an error boundary that reports
 * what it catches, showing `launchFailure` as its `arrivalProblem`, and the
 * telemetry status control above the footer. An app with a demo offers it
 * first among the servers to pick.
 */
function ConnectMenuPage({
  app,
  registration,
  telemetryApp,
  redirectUri,
  launchFailure,
  hasDemo,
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
  /** Whether the app has an in-browser demo for the menu to offer. */
  readonly hasDemo: boolean
}): JSX.Element {
  return (
    <AppLandingPage app={app} aboveFooter={<ConsentStatusControl />}>
      <CrashReportingBoundary extraContext={{ app: telemetryApp }} headingLevel={2}>
        <ConnectMenu
          target="fhir-r4"
          clientId={registration.clientId}
          scope={registration.scope}
          redirectUri={redirectUri}
          presetGroups={
            hasDemo
              ? [DEMO_SERVER_PRESET_GROUP, ...DEFAULT_SERVER_PRESET_GROUPS]
              : DEFAULT_SERVER_PRESET_GROUPS
          }
          arrivalProblem={Option.getOrUndefined(launchFailure)}
        />
      </CrashReportingBoundary>
    </AppLandingPage>
  )
}

export { ConnectMenuPage }
