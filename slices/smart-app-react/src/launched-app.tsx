import { BrandBar } from '@wildflowerhealthio/branding-react'
import { CrashReportingBoundary } from '@wildflowerhealthio/telemetry-react'
import type { JSX, ReactNode } from 'react'

import { ConsentStatusControl } from './consent-status-control.tsx'
import { type PendingConnection, PendingConnectionContext } from './pending-connection.ts'

/**
 * The app with a connection under way: `BrandBar`, with the telemetry status
 * control at its end, then `belowBrandBar`, over `children` in an error
 * boundary that reports what it catches, under the {@link PendingConnection}
 * their `SmartHandshakeGate` completes.
 */
function LaunchedApp({
  pendingConnection,
  belowBrandBar,
  telemetryApp,
  children,
}: {
  readonly pendingConnection: PendingConnection
  /** A line that stays under the brand bar: `InProcessServerLine`, when the app is open on a server inside the page. */
  readonly belowBrandBar: ReactNode
  /** The app's id, which a crash report carries. */
  readonly telemetryApp: string
  /** The app itself. */
  readonly children: ReactNode
}): JSX.Element {
  return (
    <PendingConnectionContext value={pendingConnection}>
      <BrandBar trailing={<ConsentStatusControl />} />
      {belowBrandBar}
      <CrashReportingBoundary extraContext={{ app: telemetryApp }}>
        {children}
      </CrashReportingBoundary>
    </PendingConnectionContext>
  )
}

export { LaunchedApp }
