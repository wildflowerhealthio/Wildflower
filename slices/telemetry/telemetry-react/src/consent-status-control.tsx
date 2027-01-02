import type { JSX } from 'react'

import { useTelemetryConsentControls } from './telemetry-consent-context.ts'
import { TelemetryStatusControl } from './telemetry-status-control.tsx'

/**
 * The {@link TelemetryStatusControl} of the surrounding
 * `TelemetryConsentGate`: it reads the gate's answer out in the gate's words,
 * and reopens its dialog when pressed. Throws outside a gate.
 */
const ConsentStatusControl = (): JSX.Element => {
  const { consent, copy, reopen } = useTelemetryConsentControls()
  return <TelemetryStatusControl consent={consent} copy={copy} onPress={reopen} />
}

export { ConsentStatusControl }
