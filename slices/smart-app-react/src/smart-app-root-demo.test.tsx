import { cleanup, render, screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { TELEMETRY_CONSENT_COPY } from '@wildflowerhealthio/branding-core'
import type * as FhirSmart from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  decodeFhirBaseUrl,
  encodeLaunchError,
  LAUNCH_ERROR_PARAM,
  SmartHandshake,
  smartRuntimeFor,
  type SmartRuntime,
  useRunSmart,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { stubConnection } from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { DEMO_GROUP_NAME, DEMO_LINE_TEXT } from '@wildflowerhealthio/smart-app-core'
import { writeConsent } from '@wildflowerhealthio/telemetry-core'
import type * as TelemetryWeb from '@wildflowerhealthio/telemetry-web'
import { StrictMode, type JSX } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { SmartAppRoot } from './smart-app-root.tsx'
import { SmartHandshakeGate } from './smart-handshake-gate.tsx'

// Starting telemetry is stubbed at the module boundary, as if it always starts.
const { setLaunchTagMock, setFhirServerHostMock } = vi.hoisted(() => ({
  setLaunchTagMock: vi.fn<typeof TelemetryWeb.setLaunchTag>(),
  setFhirServerHostMock: vi.fn<typeof TelemetryWeb.setFhirServerHost>(),
}))
vi.mock('@wildflowerhealthio/telemetry-web', async (importOriginal) => ({
  ...(await importOriginal<typeof TelemetryWeb>()),
  initConsentedTelemetry: () => true,
  setLaunchTag: setLaunchTagMock,
  setFhirServerHost: setFhirServerHostMock,
}))

// jsdom cannot leave the page, so what a failed demo is sent back to the app
// root with is read off a spy.
const { redirectToRootMock } = vi.hoisted(() => ({
  redirectToRootMock: vi.fn<typeof FhirSmart.useRedirectToRootOnFailure>(),
}))
vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async (importOriginal) => ({
  ...(await importOriginal<typeof FhirSmart>()),
  useRedirectToRootOnFailure: redirectToRootMock,
}))

/** The in-browser demo, from the real connect menu to the app and back out. */

const DEMO_SERVER = 'https://demo.invalid/fhir'

const demoRuntime = (): SmartRuntime =>
  smartRuntimeFor(stubConnection({ fhirBaseUrl: decodeFhirBaseUrl(DEMO_SERVER) }))

const fetchMock = vi.fn<typeof fetch>(() => Promise.reject(new Error('no network')))

beforeEach(() => {
  // A returning visitor's answer, so the page is past the consent dialog.
  writeConsent(window.localStorage, {
    version: TELEMETRY_CONSENT_COPY.version,
    crashReports: false,
    performance: false,
    decidedAt: '2026-09-29T12:00:00.000Z',
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
  window.localStorage.clear()
  vi.unstubAllGlobals()
  fetchMock.mockClear()
  redirectToRootMock.mockClear()
  setLaunchTagMock.mockClear()
  setFhirServerHostMock.mockClear()
})

/** Says which server the app is over, and whether the tree provides the runtime the gate gave it. */
function ServerLine({ runtime }: { readonly runtime: SmartRuntime }): JSX.Element {
  const providedRunSmart = useRunSmart()
  return (
    <p>
      App over {runtime.connection.fhirBaseUrl},{' '}
      {providedRunSmart === runtime.runSmart ? 'one runtime' : 'two runtimes'}
    </p>
  )
}

/** A routed app served from `/strength/`, opened at the page's URL. */
const renderApp = (props: {
  readonly openDemo?: () => Promise<SmartRuntime>
  readonly replaceLocation?: (url: string) => void
}): void => {
  render(
    <StrictMode>
      <SmartAppRoot
        app="strength"
        registration={{ clientId: 'strength', scope: 'openid' }}
        telemetry={{ dsn: '', app: 'strength-web' }}
        basepath="/strength/"
        {...props}
      >
        <SmartHandshakeGate connecting={<p>Connecting…</p>}>
          {(runtime) => <ServerLine runtime={runtime} />}
        </SmartHandshakeGate>
      </SmartAppRoot>
    </StrictMode>
  )
}

const openTheDemo = (): Promise<void> =>
  userEvent.click(screen.getByRole('button', { name: 'Open the demo' }))

describe('SmartAppRoot’s in-browser demo', () => {
  it('is offered only by an app that has one', () => {
    renderApp({})
    expect(screen.queryByRole('heading', { name: 'Launch with a FHIR server' })).not.toBeNull()
    expect(screen.queryByRole('region', { name: DEMO_GROUP_NAME })).toBeNull()

    cleanup()
    renderApp({ openDemo: () => Promise.resolve(demoRuntime()) })
    expect(screen.queryByRole('region', { name: DEMO_GROUP_NAME })).not.toBeNull()
  })

  it('opens the app over the demo’s runtime at the app root, asking no server', async () => {
    // A failed launch, landed back on a deep route.
    const failure = encodeLaunchError({
      error: 'AuthorizeFailed',
      message: 'Failed to fetch',
      iss: 'https://ruth.wildflowerhealth.io',
    })
    window.history.replaceState(
      { __TSR_index: 3 },
      '',
      `/strength/patients/123?${LAUNCH_ERROR_PARAM}=${failure}`
    )
    const openDemo = vi.fn(() => Promise.resolve(demoRuntime()))
    renderApp({ openDemo })
    expect(openDemo).not.toHaveBeenCalled()

    await openTheDemo()

    expect(await screen.findByText(`App over ${DEMO_SERVER}, one runtime`)).not.toBeNull()
    expect(screen.queryByText(DEMO_LINE_TEXT)).not.toBeNull()
    expect(screen.queryByRole('region', { name: DEMO_GROUP_NAME })).toBeNull()
    expect(window.location.href).toBe(`${window.location.origin}/strength/`)
    expect(window.history.state).toEqual({ __TSR_index: 3 })
    expect(openDemo).toHaveBeenCalledTimes(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('takes the menu’s place at once, saying it is a demo while the demo loads', async () => {
    renderApp({ openDemo: () => new Promise<SmartRuntime>(() => {}) })

    await openTheDemo()

    expect(screen.queryByRole('region', { name: DEMO_GROUP_NAME })).toBeNull()
    expect(document.activeElement?.textContent).toContain(DEMO_LINE_TEXT)
    expect(screen.queryByText('Connecting…')).not.toBeNull()
  })

  it('tags what the demo reports as the demo’s, on a server it does not name', async () => {
    renderApp({ openDemo: () => Promise.resolve(demoRuntime()) })
    expect(setLaunchTagMock).not.toHaveBeenCalled()

    await openTheDemo()
    await screen.findByText(/App over/)

    expect(setLaunchTagMock).toHaveBeenCalledWith('demo')
    expect(setFhirServerHostMock).toHaveBeenCalledWith('demo.invalid')
  })

  it('leaves for a fresh app root', async () => {
    const replaceLocation = vi.fn<(url: string) => void>()
    renderApp({ replaceLocation, openDemo: () => Promise.resolve(demoRuntime()) })
    await openTheDemo()

    await userEvent.click(await screen.findByRole('button', { name: 'Leave the demo' }))

    expect(replaceLocation.mock.calls).toEqual([[`${window.location.origin}/strength/`]])
  })

  it('goes back to the app root with why, as a failed sign-in does, when the demo does not open', async () => {
    renderApp({ openDemo: () => Promise.reject(new Error('index.json: Failed to fetch')) })
    await openTheDemo()

    expect(await screen.findByText(/index\.json: Failed to fetch/)).not.toBeNull()
    expect(redirectToRootMock).toHaveBeenLastCalledWith(
      SmartHandshake.Failed({ error: { reason: 'index.json: Failed to fetch' } }),
      `${window.location.origin}/strength/`,
      'DemoFailed'
    )
  })
})
