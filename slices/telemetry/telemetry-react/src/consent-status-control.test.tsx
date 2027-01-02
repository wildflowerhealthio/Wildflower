import { fireEvent, render, screen } from '@testing-library/react'
import { TELEMETRY_CONSENT_COPY } from '@wildflowerhealthio/branding-core'
import { afterEach, expect, it, vi } from 'vite-plus/test'

import { ConsentStatusControl } from './consent-status-control.tsx'
import { TelemetryConsentContext } from './telemetry-consent-context.ts'

afterEach(() => {
  document.body.innerHTML = ''
})

it('should read the gate’s answer out, and reopen the gate’s dialog when pressed', () => {
  const reopen = vi.fn()
  render(
    <TelemetryConsentContext
      value={{
        consent: {
          version: 1,
          decidedAt: '2026-09-29T12:00:00.000Z',
          crashReports: false,
          performance: false,
        },
        copy: TELEMETRY_CONSENT_COPY,
        reopen,
      }}
    >
      <ConsentStatusControl />
    </TelemetryConsentContext>
  )

  fireEvent.click(screen.getByRole('button', { name: 'Telemetry: off, change telemetry settings' }))

  expect(reopen).toHaveBeenCalledOnce()
})
