import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { TELEMETRY_CONSENT_COPY } from '@wildflowerhealthio/branding-core'
import type * as FhirSmart from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  decodeFhirBaseUrl,
  EMPTY_IN_PROCESS_BASE_URL,
  IN_PROCESS_BASE_URL,
  SmartHandshake,
  smartRuntimeFor,
  type SmartRuntime,
  useRunSmart,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { stubConnection } from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { DEMO_COPY, EMPTY_SERVER_COPY } from '@wildflowerhealthio/smart-app-core'
import { writeConsent } from '@wildflowerhealthio/telemetry-core'
import type * as TelemetryWeb from '@wildflowerhealthio/telemetry-web'
import { Option } from 'effect'
import { StrictMode, type JSX } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vite-plus/test'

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

// jsdom cannot leave the page, so what a server that does not open is sent back
// to the app root with is read off a spy.
const { redirectToRootMock } = vi.hoisted(() => ({
  redirectToRootMock: vi.fn<typeof FhirSmart.useRedirectToRootOnFailure>(),
}))
vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async (importOriginal) => ({
  ...(await importOriginal<typeof FhirSmart>()),
  useRedirectToRootOnFailure: redirectToRootMock,
}))

/**
 * The servers inside the page, the app's demo and the empty server: a sign-in
 * to either, from the real connect menu or a launch link, across the redirect,
 * to the app and back out. The empty server is the real one.
 */

const APP_ROOT = `${window.location.origin}/strength/`

/**
 * A runtime standing in for the one an app's `openDemo` builds, at
 * `fhirBaseUrl`: the demo's address, unless a test says otherwise. Its launch
 * patient tells it from the empty server's runtime, and from the one a sign-in
 * alone would make.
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

/** An `openDemo` whose demo opens. */
const openDemo = (): Promise<SmartRuntime> => Promise.resolve(demoRuntime())

/** What of the root a test chooses. */
interface AppProps {
  readonly openDemo: () => Promise<SmartRuntime>
  readonly replaceLocation?: (url: string) => void
}

/** A routed app served from `/strength/`, opened at the page's URL. */
const renderApp = (props: AppProps): void => {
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
const loadPage = (url: string, props: AppProps): void => {
  cleanup()
  assign.mockClear()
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

/** The demo, as the menu offers it and the page says it is open. */
const DEMO = {
  server: 'the demo',
  group: DEMO_COPY.groupName,
  address: IN_PROCESS_BASE_URL.href,
  button: DEMO_COPY.presetLabel,
  launchedOn: 'App launched on the-demo’s-patient, one runtime',
  line: 'This is a demo with made-up records. Changes are kept until this tab closes or refreshes.',
  leave: 'Leave the demo',
}

/** The empty server, as the menu offers it and the page says it is open. */
const EMPTY_SERVER = {
  server: 'the empty server',
  group: EMPTY_SERVER_COPY.groupName,
  address: EMPTY_IN_PROCESS_BASE_URL.href,
  button: EMPTY_SERVER_COPY.presetLabel,
  launchedOn: 'App launched on nobody, one runtime',
  line: 'This server started with no records. Changes are kept until this tab closes or refreshes.',
  leave: 'Leave this server',
}

const pressOnTheMenu = async ({ group, button }: typeof DEMO): Promise<void> => {
  const offered = screen.getByRole('region', { name: group })
  await userEvent.click(within(offered).getByRole('button', { name: button }))
}

/** Pick `picked` on the menu at the app root, and follow the page to where the pick sends it. */
const openFromTheMenu = async (picked: typeof DEMO, props: AppProps): Promise<void> => {
  loadPage('/strength/', props)
  await pressOnTheMenu(picked)
  loadPage(await whereThePageWasSent(), props)
}

describe('SmartAppRoot’s servers inside the page', () => {
  it('are the first two servers to pick, the demo and then the empty one', () => {
    loadPage('/strength/', { openDemo })

    for (const { group, address } of [DEMO, EMPTY_SERVER]) {
      const offered = screen.getByRole('region', { name: group })
      expect(within(offered).queryByText(address)).not.toBeNull()
    }
    const picks = screen.getAllByRole('button', { name: /Launch|Open|Start/u })
    expect(picks.length).toBeGreaterThan(2)
    expect(picks.slice(0, 2).map((pick) => pick.textContent)).toEqual([
      DEMO.button,
      EMPTY_SERVER.button,
    ])
  })

  describe.each([DEMO, EMPTY_SERVER])('$server', (picked) => {
    it('is signed in to as any open server is, asking no server and opening no demo', async () => {
      const openDemoSpy = vi.fn(openDemo)
      loadPage('/strength/', { openDemo: openDemoSpy })

      await pressOnTheMenu(picked)

      const sentTo = new URL(await whereThePageWasSent())
      expect(`${sentTo.origin}${sentTo.pathname}`).toBe(APP_ROOT)
      expect([...sentTo.searchParams.keys()]).toEqual(['state'])
      expect(openDemoSpy).not.toHaveBeenCalled()
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('opens the app over its runtime once the sign-in comes back, under its own line', async () => {
      await openFromTheMenu(picked, { openDemo })

      expect(await screen.findByText(picked.launchedOn)).not.toBeNull()
      expect(await screen.findByText(picked.line)).not.toBeNull()
      // The address bar itself: `window.location` is the stand-in that records leaving.
      expect(document.location.href).toBe(APP_ROOT)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('opens from a launch link that names it', async () => {
      loadPage(`/strength/?iss=${encodeURIComponent(picked.address)}`, { openDemo })
      expect(screen.queryByText(/^Launching /u)).not.toBeNull()

      loadPage(await whereThePageWasSent(), { openDemo })

      expect(await screen.findByText(picked.launchedOn)).not.toBeNull()
      expect(await screen.findByText(picked.line)).not.toBeNull()
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('has what it reports tagged as a demo’s once it is connected', async () => {
      await openFromTheMenu(picked, { openDemo })
      expect(setLaunchTagMock).not.toHaveBeenCalled()

      await screen.findByText(picked.line)

      await waitFor(() => expect(setLaunchTagMock).toHaveBeenCalledWith('demo'))
    })

    it('is left for a fresh app root', async () => {
      const replaceLocation = vi.fn<(url: string) => void>()
      await openFromTheMenu(picked, { openDemo, replaceLocation })

      await userEvent.click(await screen.findByRole('button', { name: picked.leave }))

      expect(replaceLocation.mock.calls).toEqual([[APP_ROOT]])
    })
  })

  it.each([
    { first: DEMO, second: EMPTY_SERVER },
    { first: EMPTY_SERVER, second: DEMO },
  ])(
    'open $second.server when it is picked after leaving $first.server',
    async ({ first, second }) => {
      await openFromTheMenu(first, { openDemo })
      expect(await screen.findByText(first.line)).not.toBeNull()

      await openFromTheMenu(second, { openDemo })

      expect(await screen.findByText(second.launchedOn)).not.toBeNull()
      expect(await screen.findByText(second.line)).not.toBeNull()
      expect(screen.queryByText(first.line)).toBeNull()
    }
  )

  it('go back to the app root with why, as any failed sign-in does, when the demo does not open', async () => {
    await openFromTheMenu(DEMO, {
      openDemo: () => Promise.reject(new Error('index.json: Failed to fetch')),
    })

    expect(await screen.findByText(/index\.json: Failed to fetch/u)).not.toBeNull()
    expect(screen.queryByText(DEMO.line)).toBeNull()
    expect(redirectToRootMock).toHaveBeenLastCalledWith(
      SmartHandshake.Failed({
        error: { reason: 'The demo did not open: index.json: Failed to fetch' },
      }),
      APP_ROOT
    )
  })

  it('go back to the app root with why when the empty server’s code does not load', async () => {
    vi.doMock('@wildflowerhealthio/fhir-r4-react/smart/in-process', () => {
      throw new Error('Failed to fetch')
    })
    onTestFinished(() => {
      vi.doUnmock('@wildflowerhealthio/fhir-r4-react/smart/in-process')
    })

    await openFromTheMenu(EMPTY_SERVER, { openDemo })

    expect(await screen.findByText(/^The empty server did not open: ./u)).not.toBeNull()
    expect(screen.queryByText(EMPTY_SERVER.line)).toBeNull()
    const reason: unknown = expect.stringMatching(/^The empty server did not open: (?!.*demo)/u)
    expect(redirectToRootMock).toHaveBeenLastCalledWith(
      { _tag: 'Failed', error: { reason } },
      APP_ROOT
    )
  })

  it('open the empty one when the demo would not open', async () => {
    const openDemoThatFails = vi.fn(() => Promise.reject(new Error('index.json: Failed to fetch')))

    await openFromTheMenu(EMPTY_SERVER, { openDemo: openDemoThatFails })

    expect(await screen.findByText(EMPTY_SERVER.launchedOn)).not.toBeNull()
    expect(openDemoThatFails).not.toHaveBeenCalled()
  })

  it.each(['https://fhir.example/r4', EMPTY_IN_PROCESS_BASE_URL.href])(
    'refuse a demo whose server is at %s, not the demo’s address',
    async (fhirBaseUrl) => {
      await openFromTheMenu(DEMO, { openDemo: () => Promise.resolve(demoRuntime(fhirBaseUrl)) })

      expect(
        await screen.findByText(
          'The demo did not open: its server is not the one at https://in-process.invalid/fhir.'
        )
      ).not.toBeNull()
      expect(screen.queryByText(/App launched on/u)).toBeNull()
    }
  )
})
