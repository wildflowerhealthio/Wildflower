import { TELEMETRY_CONSENT_COPY } from '@wildflowerhealthio/branding-core'
import {
  TelemetryStatusControl,
  useTelemetryConsentControls,
} from '@wildflowerhealthio/telemetry-react'
import type { JSX } from 'react'

/**
 * The telemetry status control, reading the answer out of the surrounding
 * `TelemetryConsentGate` and reopening its dialog when pressed.
 */
function ConsentStatusControl(): JSX.Element {
  const { consent, reopen } = useTelemetryConsentControls()
  return <TelemetryStatusControl consent={consent} copy={TELEMETRY_CONSENT_COPY} onPress={reopen} />
}

export { ConsentStatusControl }
