import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TELEMETRY_CONSENT_COPY } from '@wildflowerhealthio/branding-core'
import {
  decodeFhirBaseUrl,
  EMPTY_IN_PROCESS_BASE_URL,
  IN_PROCESS_BASE_URL,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { inProcessServerAt } from '@wildflowerhealthio/smart-app-react'
import { TelemetryConsentContext } from '@wildflowerhealthio/telemetry-react'
import { DateTime, Option } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

import { SignedInApp } from './app-root.tsx'
import { openAuthorizationServer } from './in-process-authorization-server.ts'

afterEach(() => {
  cleanup()
})

describe('the line above a server inside the page', () => {
  it.each([
    {
      server: 'the demo',
      serverUrl: IN_PROCESS_BASE_URL.href,
      lineText: /^This is a demo with made-up records\./,
      leaveLabel: 'Leave the demo',
    },
    {
      server: 'the empty server',
      serverUrl: EMPTY_IN_PROCESS_BASE_URL.href,
      lineText: /^This server started with no records\./,
      leaveLabel: 'Leave this server',
    },
  ])(
    'names $server, and leaves it from the lists and from a grant',
    async ({ serverUrl, lineText, leaveLabel }) => {
      // Arrange
      const leaveServer = vi.fn()
      mountSignedInApp({ serverUrl, leaveServer })
      const grantRow = await screen.findByText(grant.clientId)
      expect(screen.getByText(lineText)).toBeTruthy()

      // Act
      fireEvent.click(screen.getByRole('button', { name: leaveLabel }))

      // Assert
      expect(leaveServer).toHaveBeenCalledTimes(1)

      // Act
      fireEvent.click(grantRow)
      await screen.findByRole('heading', { name: 'Approved App' })
      fireEvent.click(screen.getByRole('button', { name: leaveLabel }))

      // Assert
      expect(leaveServer).toHaveBeenCalledTimes(2)
    }
  )

  it('is not there on a server on the network', async () => {
    // Act
    mountSignedInApp({ serverUrl: 'https://ruth.wildflowerhealth.io', leaveServer: vi.fn() })

    // Assert
    expect(await screen.findByRole('heading', { name: 'Access' })).toBeTruthy()
    expect(screen.queryByText(/until this tab closes or refreshes/)).toBeNull()
  })
})

// Helpers

const grant = {
  id: 'grant-1',
  clientId: 'client-1',
  scopes: ['system/MedicationRequest.rs'],
  grantType: 'authorization_code',
  redirectUri: 'https://medications.example/',
  grantedAt: DateTime.unsafeMake('2026-09-01T12:00:00.000Z'),
  lastUsedAt: null,
  patient: null,
} as const

/** What a `TelemetryConsentGate` gives a page whose reader turned both switches off. */
const telemetryDeclined = {
  consent: {
    version: TELEMETRY_CONSENT_COPY.version,
    crashReports: false,
    performance: false,
    decidedAt: '2026-09-29T12:00:00.000Z',
  },
  copy: TELEMETRY_CONSENT_COPY,
  reopen: () => {},
}

/** Mount the signed-in app over the server at `serverUrl`, which holds {@link grant}. */
const mountSignedInApp = ({
  serverUrl,
  leaveServer,
}: {
  readonly serverUrl: string
  readonly leaveServer: () => void
}): void => {
  render(
    <TelemetryConsentContext.Provider value={telemetryDeclined}>
      <SignedInApp
        session={{
          serverUrl,
          authorizationApiUrl: new URL('/authorization/', serverUrl).href,
          accessToken: Option.none(),
          returnTo: undefined,
        }}
        history={createMemoryHistory({
          initialEntries: [`/?iss=${encodeURIComponent(serverUrl)}`],
        })}
        basepath="/"
        transport={openAuthorizationServer({
          grants: [grant],
          clients: [],
          browserSessions: [],
        })}
        inProcessServer={inProcessServerAt(decodeFhirBaseUrl(serverUrl))}
        onSessionExpired={() => {}}
        leaveServer={leaveServer}
      />
    </TelemetryConsentContext.Provider>
  )
}
