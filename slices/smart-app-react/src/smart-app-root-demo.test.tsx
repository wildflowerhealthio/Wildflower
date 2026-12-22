import { cleanup, render, screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { TELEMETRY_CONSENT_COPY } from '@wildflowerhealthio/branding-core'
import type * as FhirSmart from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  decodeFhirBaseUrl,
  IN_PROCESS_BASE_URL,
  SmartHandshake,
  smartRuntimeFor,
  type SmartRuntime,
  useRunSmart,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { stubConnection } from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import {
  DEMO_GROUP_NAME,
  DEMO_LINE_TEXT,
  DEMO_PRESET_LABEL,
} from '@wildflowerhealthio/smart-app-core'
import { writeConsent } from '@wildflowerhealthio/telemetry-core'
import type * as TelemetryWeb from '@wildflowerhealthio/telemetry-web'
import { Option } from 'effect'
import { StrictMode, type JSX } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { SmartAppRoot } from './smart-app-root.tsx'
import { SmartHandshakeGate } from './smart-handshake-gate.tsx'

// Starting telemetry is stubbed at the module boundary, as if it always starts.
const { setLaunchTagMock } = vi.hoisted(() => ({
  setLaunchTagMock: vi.fn<typeof TelemetryWeb.setLaunchTag>(),
}))
vi.mock('@wildflowerhealthio/telemetry-web', async (importOriginal) => ({
  ...(await importOriginal<typeof TelemetryWeb>()),
  initConsentedTelemetry: () => true,
  setLaunchTag: setLaunchTagMock,
}))

// jsdom cannot leave the page, so what a demo that does not open is sent back
// to the app root with is read off a spy.
const { redirectToRootMock } = vi.hoisted(() => ({
  redirectToRootMock: vi.fn<typeof FhirSmart.useRedirectToRootOnFailure>(),
}))
vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async (importOriginal) => ({
  ...(await importOriginal<typeof FhirSmart>()),
  useRedirectToRootOnFailure: redirectToRootMock,
}))

/**
 * The in-browser demo: a sign-in to the server inside the page, from the real
 * connect menu or a launch link, across the redirect, to the app and back out.
 */

const APP_ROOT = `${window.location.origin}/strength/`

/**
 * A runtime standing in for the one an app's `openDemo` builds, at
 * `fhirBaseUrl`: the server inside the page, unless a test says otherwise. Its
 * launch patient tells it from the runtime a sign-in alone would make.
 */
const demoRuntime = (fhirBaseUrl: string = IN_PROCESS_BASE_URL.href): SmartRuntime =>
  smartRuntimeFor(
    stubConnection({
      fhirBaseUrl: decodeFhirBaseUrl(fhirBaseUrl),
      launchPatientId: Option.some('the-demo’s-patient'),
    })
  )

const fetchMock = vi.fn<typeof fetch>(() => Promise.reject(new Error('no network')))

/** Where the page was last sent: jsdom cannot go there, so a test goes by hand. */
const assign = vi.fn<(url: string) => void>()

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
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
  window.localStorage.clear()
  window.sessionStorage.clear()
  fetchMock.mockClear()
  assign.mockClear()
  redirectToRootMock.mockClear()
  setLaunchTagMock.mockClear()
})

/** Says which patient the app was launched on, and whether the tree provides the runtime the gate gave it. */
function LaunchLine({ runtime }: { readonly runtime: SmartRuntime }): JSX.Element {
  const providedRunSmart = useRunSmart()
  return (
    <p>
      App launched on {Option.getOrElse(runtime.connection.launchPatientId, () => 'nobody')},{' '}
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
          {(runtime) => <LaunchLine runtime={runtime} />}
        </SmartHandshakeGate>
      </SmartAppRoot>
    </StrictMode>
  )
}

/** The page at `url`, as it would be after loading it: a fresh render, with leaving it recorded. */
const loadPage = (url: string, props: Parameters<typeof renderApp>[0]): void => {
  cleanup()
  vi.unstubAllGlobals()
  vi.stubGlobal('fetch', fetchMock)
  window.history.replaceState(null, '', url)
  vi.stubGlobal('location', Object.assign(new URL(window.location.href), { assign }))
  renderApp(props)
}

/** Where the page was sent, once it has been. */
const whereThePageWasSent = async (): Promise<string> => {
  await vi.waitFor(() => {
    expect(assign).toHaveBeenCalledTimes(1)
  })
  return assign.mock.calls[0]?.[0] ?? ''
}

const demoGroup = (): HTMLElement => screen.getByRole('region', { name: DEMO_GROUP_NAME })

/** Pick the demo on the menu at the app root, and follow the page to where the pick sends it. */
const openTheDemoFromTheMenu = async (props: Parameters<typeof renderApp>[0]): Promise<void> => {
  loadPage('/strength/', props)
  await userEvent.click(within(demoGroup()).getByRole('button', { name: DEMO_PRESET_LABEL }))
  loadPage(await whereThePageWasSent(), props)
}

describe('SmartAppRoot’s in-browser demo', () => {
  it('is offered only by an app that has one, first among the servers to pick', () => {
    loadPage('/strength/', {})
    expect(screen.queryByRole('heading', { name: 'Launch with a FHIR server' })).not.toBeNull()
    expect(screen.queryByRole('region', { name: DEMO_GROUP_NAME })).toBeNull()

    loadPage('/strength/', { openDemo: () => Promise.resolve(demoRuntime()) })
    expect(within(demoGroup()).queryByText(IN_PROCESS_BASE_URL.href)).not.toBeNull()
    const [firstPick] = screen.getAllByRole('button', { name: /Launch|Open/u })
    expect(firstPick?.textContent).toBe(DEMO_PRESET_LABEL)
  })

  it('signs in to the server inside the page as to any open server, asking no server and loading no demo', async () => {
    const openDemo = vi.fn(() => Promise.resolve(demoRuntime()))
    loadPage('/strength/', { openDemo })

    await userEvent.click(within(demoGroup()).getByRole('button', { name: DEMO_PRESET_LABEL }))

    const sentTo = new URL(await whereThePageWasSent())
    expect(`${sentTo.origin}${sentTo.pathname}`).toBe(APP_ROOT)
    expect([...sentTo.searchParams.keys()]).toEqual(['state'])
    expect(openDemo).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('opens the app over the demo’s runtime once the sign-in comes back, under the demo line', async () => {
    const openDemo = vi.fn(() => Promise.resolve(demoRuntime()))

    await openTheDemoFromTheMenu({ openDemo })

    expect(
      await screen.findByText('App launched on the-demo’s-patient, one runtime')
    ).not.toBeNull()
    expect(await screen.findByText(DEMO_LINE_TEXT)).not.toBeNull()
    // The address bar itself: `window.location` is the stand-in that records leaving.
    expect(document.location.href).toBe(APP_ROOT)
    expect(openDemo).toHaveBeenCalledTimes(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('opens from a launch link that names the server inside the page', async () => {
    const props = { openDemo: () => Promise.resolve(demoRuntime()) }
    loadPage(`/strength/?iss=${encodeURIComponent(IN_PROCESS_BASE_URL.href)}`, props)
    expect(screen.queryByText(/^Launching /u)).not.toBeNull()

    loadPage(await whereThePageWasSent(), props)

    expect(await screen.findByText(DEMO_LINE_TEXT)).not.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('tags what the demo reports as the demo’s once it is connected', async () => {
    await openTheDemoFromTheMenu({ openDemo: () => Promise.resolve(demoRuntime()) })
    expect(setLaunchTagMock).not.toHaveBeenCalled()

    await screen.findByText(DEMO_LINE_TEXT)

    expect(setLaunchTagMock).toHaveBeenCalledWith('demo')
  })

  it('leaves for a fresh app root', async () => {
    const replaceLocation = vi.fn<(url: string) => void>()
    await openTheDemoFromTheMenu({
      replaceLocation,
      openDemo: () => Promise.resolve(demoRuntime()),
    })

    await userEvent.click(await screen.findByRole('button', { name: 'Leave the demo' }))

    expect(replaceLocation.mock.calls).toEqual([[APP_ROOT]])
  })

  it('goes back to the app root with why, as any failed sign-in does, when the demo does not open', async () => {
    await openTheDemoFromTheMenu({
      openDemo: () => Promise.reject(new Error('index.json: Failed to fetch')),
    })

    expect(await screen.findByText(/index\.json: Failed to fetch/u)).not.toBeNull()
    expect(screen.queryByText(DEMO_LINE_TEXT)).toBeNull()
    expect(redirectToRootMock).toHaveBeenLastCalledWith(
      SmartHandshake.Failed({
        error: { reason: 'The demo did not open: index.json: Failed to fetch' },
      }),
      APP_ROOT
    )
  })

  it('refuses a demo whose server is somewhere other than inside the page', async () => {
    await openTheDemoFromTheMenu({
      openDemo: () => Promise.resolve(demoRuntime('https://fhir.example/r4')),
    })

    expect(
      await screen.findByText('The demo did not open: its server is not the one inside the page.')
    ).not.toBeNull()
    expect(screen.queryByText(/App launched on/u)).toBeNull()
  })

  it('says an app with no demo has none, when a launch link asks it for one', async () => {
    loadPage(`/strength/?iss=${encodeURIComponent(IN_PROCESS_BASE_URL.href)}`, {})

    loadPage(await whereThePageWasSent(), {})

    expect(await screen.findByText('This app has no demo to open.')).not.toBeNull()
  })
})
