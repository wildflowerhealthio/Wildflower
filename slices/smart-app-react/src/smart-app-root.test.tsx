import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import {
  APP_DESCRIPTIONS,
  APP_SECTION_IDS,
  TELEMETRY_CONSENT_COPY,
  type AppSectionId,
} from '@wildflowerhealthio/branding-core'
import { type TelemetryConsent, writeConsent } from '@wildflowerhealthio/telemetry-core'
import type * as TelemetryWeb from '@wildflowerhealthio/telemetry-web'
import { Effect, Option } from 'effect'
import { StrictMode, type JSX } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  decodeFhirBaseUrl,
  decodeLaunchError,
  encodeLaunchError,
  redirectToSignIn,
  smartSignInLayer,
  RETAINED_SELF_ADDRESSED_SIGN_IN_REQUEST_KEY,
  RETAINED_SIGN_IN_REQUEST_KEY,
  rootArrivalFrom,
} from '@wildflowerhealthio/fhir-r4-react/smart'

import type { ConnectMenuProps } from './connect-menu.tsx'
import { TitledLaunchPage } from './launch-page.tsx'
import type * as RedirectForLaunchRequest from './redirect-for-launch-request.ts'
import { RETURN_ROUTE_STORAGE_KEY } from './return-route.ts'
import { SmartAppRoot, type SmartAppTelemetry } from './smart-app-root.tsx'
import { SmartHandshakeGate } from './smart-handshake-gate.tsx'

/** The part of Sentry's `captureException` hint the root sets. */
interface CaptureHint {
  readonly tags?: Readonly<Record<string, string>>
  readonly extra?: { readonly componentStack?: string }
}

// The telemetry SDK is the collaborator whose every touch the gate controls, so
// the module boundary is where it is stubbed: each test reads back whether, and
// with what, the root started telemetry and reported. The rest of the module
// stays real, so the config the root builds is the one an app would get.
const {
  initConsentedTelemetryMock,
  setFhirServerHostMock,
  redactServerHostMock,
  captureExceptionMock,
} = vi.hoisted(() => ({
  initConsentedTelemetryMock: vi.fn<typeof TelemetryWeb.initConsentedTelemetry>(() => false),
  setFhirServerHostMock: vi.fn<typeof TelemetryWeb.setFhirServerHost>(),
  redactServerHostMock: vi.fn<typeof TelemetryWeb.redactServerHost>(),
  captureExceptionMock: vi.fn<(exception: unknown, hint?: CaptureHint) => string>(() => 'event-id'),
}))
vi.mock('@wildflowerhealthio/telemetry-web', async (importOriginal) => {
  const actual = await importOriginal<typeof TelemetryWeb>()
  return {
    ...actual,
    initConsentedTelemetry: initConsentedTelemetryMock,
    setFhirServerHost: setFhirServerHostMock,
    redactServerHost: redactServerHostMock,
    Sentry: { captureException: captureExceptionMock },
  }
})

// The FHIR server the app signs in to, faked at the wire: `fetch` answers its
// SMART configuration (`smartConfiguration`, which a test can make fail or hang)
// and its token endpoint (`tokenResponse`). Its requests are recorded, so a test
// counts how often the single-use launch would have been spent (discovery) and
// how often the single-use code would have been posted (the token request).
const FHIR_SERVER_URL = 'https://fhir.example:8443/r4'
const TOKEN_ENDPOINT = 'https://fhir.example:8443/oauth/token'
const fakeServer: {
  smartConfiguration: () => Promise<Response>
  tokenResponse: unknown
  readonly requestedUrls: string[]
} = {
  smartConfiguration: () => Promise.resolve(Response.json(smartConfigurationOf({}))),
  tokenResponse: { access_token: 'token-1', token_type: 'Bearer' },
  requestedUrls: [],
}

// The root's own launch-request entry, spied through to the real one: it
// counts every sign-in the root starts for a launch.
const { redirectForLaunchRequestSpy } = vi.hoisted(() => ({
  redirectForLaunchRequestSpy: vi.fn<typeof RedirectForLaunchRequest.redirectForLaunchRequest>(),
}))
vi.mock('./redirect-for-launch-request.ts', () => ({
  redirectForLaunchRequest: redirectForLaunchRequestSpy,
}))

// The stubbed connect menu throws this from render when it is set, as a
// crashing menu would.
const connectMenuRenderFailure: { current: Error | undefined } = { current: undefined }

// The stub echoes the props it was handed as data attributes so the wiring
// (the SMART target, `clientId` / `scope` from the `registration` prop,
// `redirectUri` from the URL, the latched launch failure as `arrivalProblem`)
// is observable. The branding chrome renders for real; the menu's own banner is
// `connect-menu.test.tsx`'s.
vi.mock('./connect-menu.tsx', () => ({
  ConnectMenu: (props: ConnectMenuProps) => {
    if (connectMenuRenderFailure.current !== undefined) throw connectMenuRenderFailure.current
    return (
      <div
        data-testid="connect-menu-stub"
        data-target={props.target}
        data-client-id={props.target === 'fhir-r4' ? props.clientId : undefined}
        data-scope={props.target === 'fhir-r4' ? props.scope : undefined}
        data-redirect-uri={props.target === 'fhir-r4' ? props.redirectUri : undefined}
        data-arrival-problem={
          props.arrivalProblem instanceof Error
            ? props.arrivalProblem.message
            : props.arrivalProblem
        }
      />
    )
  },
}))

const REGISTRATION = {
  clientId: '9769f8b274370708d0d3ebb2e3e59b7c',
  scope: 'launch openid fhirUser system/MedicationRequest.rs',
}

const TELEMETRY: SmartAppTelemetry = {
  dsn: 'https://key@sentry.example/42',
  app: 'medications-web',
}

const MARKETING_ORIGIN = 'https://wildflowerhealth.io/'

const STATUS_CONTROL_NAME = /change telemetry settings/

/** An EHR launch, as the desktop base opens a server's launcher with it. */
const EHR_LAUNCH = '?iss=https%3A%2F%2Fbanting.wildflowerhealth.io&launch=xyz'

/** A sign-in's return, for a test that does not complete it. */
const SIGN_IN_RETURN = '?code=abc&state=xyz'

/** A launch the launch page could not start, as it lands in `?launchError=`. */
const FAILED_LAUNCH = encodeLaunchError({
  error: 'AuthorizeFailed',
  message: 'Failed to fetch',
  iss: 'https://banting.wildflowerhealth.io',
})

beforeEach(() => {
  stubDialogModality()
  fakeServer.smartConfiguration = () => Promise.resolve(Response.json(smartConfigurationOf({})))
  fakeServer.tokenResponse = { access_token: 'token-1', token_type: 'Bearer' }
  fakeServer.requestedUrls.length = 0
  stubFakeServerFetch()
})

afterEach(() => {
  cleanup()
  setUrl('/')
  window.localStorage.clear()
  window.sessionStorage.clear()
  restoreDialogModality()
  connectMenuRenderFailure.current = undefined
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('SmartAppRoot', () => {
  // The chrome and branch tests below run past the consent dialog, as a
  // returning visitor who declined both switches does.
  beforeEach(() => {
    storeConsent({ crashReports: false, performance: false })
  })

  it('should render the brand bar over its children when launched', () => {
    // Arrange / Act
    renderShell({ search: SIGN_IN_RETURN })

    // Assert — the brand bar is a single link back to the marketing site
    const brandLink = within(brandBar()).getByRole('link', {
      name: 'Wildflower, home',
    })
    expect(brandLink.getAttribute('href')).toBe(MARKETING_ORIGIN)
    expect(screen.queryByTestId('app')).not.toBeNull()

    // No connect menu, and no full site header nav or footer
    expect(screen.queryByTestId('connect-menu-stub')).toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Apps' })).toBeNull()
    expect(screen.queryByRole('contentinfo')).toBeNull()
  })

  it("should draw an app with a titled column where its launch page's line was", () => {
    // Arrange — the column the launch page drew before the sign-in, with the
    // app's element where its loading line was
    const launchPage = render(<TitledLaunchPage app="medications" />)
    const launchPageColumn = within(launchPage.container).getByRole('main')
    const app = document.createElement('div')
    app.dataset['testid'] = 'app'
    within(launchPageColumn).getByText('Loading…').replaceWith(app)
    const columnAroundApp = launchPageColumn.outerHTML
    launchPage.unmount()

    // Act
    renderShell({ search: SIGN_IN_RETURN })

    // Assert
    expect(screen.getByRole('main').outerHTML).toBe(columnAroundApp)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Medication Viewer')
  })

  it("should put the app's class on its titled column", () => {
    // Arrange / Act
    renderShell({ search: SIGN_IN_RETURN, columnClassName: 'chat-page' })

    // Assert
    expect(screen.getByRole('main').classList.contains('chat-page')).toBe(true)
    expect(within(screen.getByRole('main')).queryByTestId('app')).not.toBeNull()
  })

  it('should draw an app that lays out its own page with no column around it', () => {
    // Arrange / Act
    renderShell({ app: 'importer', search: SIGN_IN_RETURN })

    // Assert
    expect(screen.queryByTestId('app')).not.toBeNull()
    expect(screen.queryByRole('main')).toBeNull()
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  })

  it('should render the site header, connect menu, and footer when not launched', () => {
    // Arrange / Act
    renderShell({ search: '' })

    // Assert — full site chrome: header with the primary nav, a main region, a footer
    expect(screen.getByRole('banner').id).toBe('top')
    expect(screen.queryByRole('navigation', { name: 'Apps' })).not.toBeNull()
    expect(screen.queryByRole('contentinfo')).not.toBeNull()

    // The connect menu renders inside the main region; the children do not render
    expect(within(screen.getByRole('main')).queryByTestId('connect-menu-stub')).not.toBeNull()
    expect(screen.queryByTestId('app')).toBeNull()
  })

  it('should hand the connect menu the SMART target, the registration and this root as its redirect', () => {
    // Arrange — served from a subpath, with a query that must not leak into the redirect
    setUrl('/importer/index.html?utm_source=email')

    // Act
    renderShell({})

    // Assert
    const menu = screen.getByTestId('connect-menu-stub')
    expect(menu.getAttribute('data-target')).toBe('fhir-r4')
    expect(menu.getAttribute('data-client-id')).toBe(REGISTRATION.clientId)
    expect(menu.getAttribute('data-scope')).toBe(REGISTRATION.scope)
    expect(menu.getAttribute('data-redirect-uri')).toBe(`${window.location.origin}/importer/`)
  })

  it('should hand the connect menu the basepath as its redirect on a deep route', () => {
    // Arrange — a plain visit to a routed app's nested route
    setUrl('/strength/patients/123/today')

    // Act
    renderShell({ basepath: '/strength/' })

    // Assert
    expect(screen.getByTestId('connect-menu-stub').getAttribute('data-redirect-uri')).toBe(
      `${window.location.origin}/strength/`
    )
  })

  it('should resolve every header nav link as an absolute published-site URL', () => {
    // Arrange / Act
    renderShell({ search: '' })

    // Assert — the brand link leaves for the marketing site, and every nav link
    // for an app's own origin under it
    const brandLink = screen.getByRole('link', { name: 'Wildflower, home' })
    expect(brandLink.getAttribute('href')).toBe(MARKETING_ORIGIN)

    const navLinks = within(screen.getByRole('navigation', { name: 'Apps' })).getAllByRole('link')
    const hrefs = navLinks.map((link) => link.getAttribute('href'))
    expect(hrefs).not.toHaveLength(0)
    for (const href of hrefs) {
      expect(href).toMatch(/^https:\/\/[a-z-]+\.wildflowerhealth\.io\/$/)
    }
  })

  it.each(APP_SECTION_IDS)(
    'should introduce "%s" as the page’s only h1 when not launched',
    (app) => {
      // Arrange / Act
      renderShell({ app, search: '' })

      // Assert — the site header's brand is a div, so the app name is the only h1
      const headings = screen.getAllByRole('heading', { level: 1 })
      expect(headings.map((heading) => heading.textContent)).toEqual([APP_DESCRIPTIONS[app].name])
      expect(
        within(screen.getByRole('main')).getByText(APP_DESCRIPTIONS[app].paragraphs[0])
      ).toBeDefined()
    }
  )

  describe('with no `search` prop, the URL decides', () => {
    it.each([
      { search: '?code=abc&state=xyz', expectApp: true },
      { search: '?state=xyz', expectApp: true },
      { search: '', expectApp: false },
      { search: '?utm_source=email', expectApp: false },
      { search: '?error=access_denied&state=xyz', expectApp: false },
    ])('should render children=$expectApp for "$search"', ({ search, expectApp }) => {
      // Arrange
      setUrl(`/${search}`)

      // Act
      renderShell({})

      // Assert — exactly one of the two branches is mounted
      expect(screen.queryByTestId('app') !== null).toBe(expectApp)
      expect(screen.queryByTestId('connect-menu-stub') !== null).toBe(!expectApp)
    })
  })

  it('should keep the children mounted after the callback params leave the URL', () => {
    // Arrange — a launch in progress
    setUrl('/?code=abc&state=xyz')
    const { rerender } = render(<Shell />)
    expect(screen.queryByTestId('app')).not.toBeNull()

    // Act — completing the handshake strips `code`/`state` from the URL; a
    // later re-render must not re-read it
    setUrl('/')
    rerender(<Shell />)

    // Assert — still the launched branch
    expect(screen.queryByTestId('app')).not.toBeNull()
    expect(screen.queryByTestId('connect-menu-stub')).toBeNull()
  })

  it('should ignore a change of the `search` prop after mount', () => {
    // Arrange
    const { rerender } = render(<Shell search="" />)
    expect(screen.queryByTestId('connect-menu-stub')).not.toBeNull()

    // Act
    rerender(<Shell search={SIGN_IN_RETURN} />)

    // Assert — still the standalone branch it mounted with
    expect(screen.queryByTestId('connect-menu-stub')).not.toBeNull()
    expect(screen.queryByTestId('app')).toBeNull()
  })

  it('should run the children’s SMART handshake on the one client it provides', () => {
    // Arrange
    const seen: QueryClient[] = []

    // Act — rendered twice (StrictMode) and then re-rendered
    const { rerender } = render(
      <StrictMode>
        <SmartAppRoot
          app="medications"
          registration={REGISTRATION}
          telemetry={TELEMETRY}
          search={SIGN_IN_RETURN}
        >
          <HandshakeProbe seen={seen} />
        </SmartAppRoot>
      </StrictMode>
    )
    rerender(
      <StrictMode>
        <SmartAppRoot
          app="medications"
          registration={REGISTRATION}
          telemetry={TELEMETRY}
          search={SIGN_IN_RETURN}
        >
          <HandshakeProbe seen={seen} />
        </SmartAppRoot>
      </StrictMode>
    )

    // Assert — every render saw the same client, and the one handshake query
    // (StrictMode's double mount included) lives on it
    expect(new Set(seen).size).toBe(1)
    expect(seen[0].getQueryCache().getAll()).toHaveLength(1)
  })

  it('should hand a failed launch to the connect menu as its arrival problem', () => {
    // Arrange — the URL the launch page redirects to when `redirectToSignIn`
    // fails (an unreachable or CORS-blocked `iss`).
    const encoded = encodeLaunchError({
      error: 'AuthorizeFailed',
      message: 'Failed to fetch',
      iss: 'https://banting.wildflowerhealth.io',
    })
    setUrl(`/?launchError=${encoded}`)

    // Act
    renderShell({})

    // Assert — the menu shows the failure, with the retry right there
    expect(arrivalProblem()).toContain('Failed to fetch')
  })

  it('should report the authorization server’s own OAuth error return', async () => {
    // Arrange — the refusal carries a `state`, which must not read as a
    // self-addressed return and make this landing silent.
    const state = await arriveFromSignIn(FHIR_SERVER_URL)
    setUrl(`/?error=access_denied&error_description=The+user+declined&state=${state}`)

    // Act
    renderShell({})

    // Assert
    expect(arrivalProblem()).toContain('The user declined')
  })

  it('should repeat nothing of an error return that answers no sign-in this tab started', () => {
    // Arrange — a link anyone could have written
    setUrl('/?error=access_denied&error_description=Call+this+number&state=xyz')

    // Act
    renderShell({})

    // Assert
    expect(arrivalProblem()).toBe(
      'A sign-in came back with an error, but it is not one this page is waiting for. Connect again.'
    )
  })

  it('should take every retained sign-in request on a refusal, and scrub it', async () => {
    // Arrange — a sign-in and a self-addressed sign-in both left requests
    const state = await arriveFromSignIn(FHIR_SERVER_URL)
    window.sessionStorage.setItem(
      RETAINED_SELF_ADDRESSED_SIGN_IN_REQUEST_KEY,
      '{"expectedState":"o","fhirBaseUrl":"x"}'
    )
    setUrl(`/?error=access_denied&error_description=The+user+declined&state=${state}&utm=kept`)

    // Act
    renderShell({})

    // Assert — the menu keeps the refusal, the records and the callback are gone
    expect(arrivalProblem()).toContain('The user declined')
    await waitFor(() => {
      expect(window.location.search).toBe('?utm=kept')
    })
    expect(window.sessionStorage.getItem(RETAINED_SIGN_IN_REQUEST_KEY)).toBeNull()
    expect(window.sessionStorage.getItem(RETAINED_SELF_ADDRESSED_SIGN_IN_REQUEST_KEY)).toBeNull()
    expect(tokenRequests()).toHaveLength(0)
  })

  it('should leave the retained sign-in requests alone on a plain visit', () => {
    // Arrange
    window.sessionStorage.setItem(
      RETAINED_SELF_ADDRESSED_SIGN_IN_REQUEST_KEY,
      '{"expectedState":"o","fhirBaseUrl":"x"}'
    )
    setUrl('/?utm=kept')

    // Act
    renderShell({})

    // Assert
    expect(
      window.sessionStorage.getItem(RETAINED_SELF_ADDRESSED_SIGN_IN_REQUEST_KEY)
    ).not.toBeNull()
  })

  it.each([
    { case: 'a plain visit', search: '', expectKept: false },
    {
      case: 'a failed launch sent back',
      search: `?launchError=${FAILED_LAUNCH}`,
      expectKept: false,
    },
    { case: 'an OAuth error return', search: '?error=access_denied&state=xyz', expectKept: false },
    { case: 'a callback', search: '?code=abc&state=xyz', expectKept: true },
  ])(
    'should clear a route a launch saved on $case, keeping it only for a callback',
    ({ search, expectKept }) => {
      // Arrange — a launch from a deep route that did not come back to complete
      window.sessionStorage.setItem(RETURN_ROUTE_STORAGE_KEY, '/calendar')
      setUrl(`/${search}`)

      // Act
      renderShell({})

      // Assert
      expect(window.sessionStorage.getItem(RETURN_ROUTE_STORAGE_KEY) !== null).toBe(expectKept)
    }
  )

  it('should hand the menu no arrival problem on a plain visit', () => {
    // Arrange / Act — the resting state: nothing failed, so nothing is announced.
    renderShell({ search: '' })

    // Assert
    expect(arrivalProblem()).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('SmartAppRoot on a launch', () => {
  beforeEach(async () => {
    // Discovery never settles, as while the authorize redirect is pending
    fakeServer.smartConfiguration = () => new Promise<never>(() => undefined)
    const actual = await vi.importActual<typeof RedirectForLaunchRequest>(
      './redirect-for-launch-request.ts'
    )
    redirectForLaunchRequestSpy.mockImplementation(actual.redirectForLaunchRequest)
  })

  // The tests below run as a returning visitor, whose stored answer skips the
  // dialog, unless they say otherwise.
  describe('with a stored consent answer', () => {
    beforeEach(() => {
      storeConsent({ crashReports: false, performance: false })
    })

    it.each([
      { case: 'an EHR launch', search: EHR_LAUNCH },
      { case: 'a lone iss', search: '?iss=https%3A%2F%2Ffhir.example%2Fr4' },
    ])('should authorize $case once, from the app root, under StrictMode', async ({ search }) => {
      // Arrange
      setUrl(`/importer/${search}`)

      // Act
      renderShell({})

      // Assert — the registration, from this page, discovering at the `iss`
      await waitFor(() => {
        expect(discoveryRequests()).toHaveLength(1)
      })
      expect(redirectForLaunchRequestSpy).toHaveBeenCalledExactlyOnceWith(
        REGISTRATION,
        rootArrivalFrom(search),
        `${window.location.origin}/importer/${search}`,
        undefined
      )
    })

    it('should authorize a launch at a nested route with the basepath as its redirect', async () => {
      // Arrange
      setUrl(`/strength/patients/123/today${EHR_LAUNCH}`)

      // Act
      renderShell({ basepath: '/strength/' })

      // Assert
      await waitFor(() => {
        expect(discoveryRequests()).toHaveLength(1)
      })
      expect(redirectForLaunchRequestSpy).toHaveBeenCalledExactlyOnceWith(
        REGISTRATION,
        rootArrivalFrom(EHR_LAUNCH),
        `${window.location.origin}/strength/patients/123/today${EHR_LAUNCH}`,
        '/strength/'
      )
    })

    it('should show the launch page, with no dialog', async () => {
      // Arrange
      setUrl(`/${EHR_LAUNCH}`)

      // Act
      renderShell({ app: 'importer' })

      // Assert — the launch page alone: no dialog, no app, no connect menu
      expect(screen.getByText('Loading…')).toBeDefined()
      expect(screen.getByRole('link', { name: 'Wildflower, home' })).toBeDefined()
      expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
      expect(openDialog()).toBeNull()
      expect(screen.queryByTestId('app')).toBeNull()
      expect(screen.queryByTestId('connect-menu-stub')).toBeNull()
      await waitFor(() => {
        expect(discoveryRequests()).toHaveLength(1)
      })
    })

    it('should draw the launch page of an app with a titled column in that column', async () => {
      // Arrange
      setUrl(`/${EHR_LAUNCH}`)

      // Act
      renderShell({ app: 'medications' })

      // Assert — the app's title over the line, in a column of the app's width
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Medication Viewer')
      expect(screen.getByRole('main').style.maxWidth).toBe('48rem')
      expect(screen.getByRole('main').textContent).toBe('Medication ViewerLoading…')
      await waitFor(() => {
        expect(discoveryRequests()).toHaveLength(1)
      })
    })

    it('should not authorize again on a later render with a new registration object', async () => {
      // Arrange — a fresh, equal registration on every render re-runs the
      // authorize effect, so only the guard keeps the launch from being spent
      // twice
      setUrl(`/${EHR_LAUNCH}`)
      const { rerender } = render(<Shell registration={{ ...REGISTRATION }} />)
      await waitFor(() => {
        expect(discoveryRequests()).toHaveLength(1)
      })

      // Act
      rerender(<Shell registration={{ ...REGISTRATION }} />)

      // Assert
      expect(redirectForLaunchRequestSpy).toHaveBeenCalledTimes(1)
    })

    it('should send a launch that fails to start to the app root as ?launchError, once', async () => {
      // Arrange — discovery fails, as for an unreachable iss
      fakeServer.smartConfiguration = () => Promise.reject(new TypeError('Failed to fetch'))
      const replaceLocation = vi.fn<(url: string) => void>()
      setUrl(`/importer/${EHR_LAUNCH}`)

      // Act
      renderShell({ replaceLocation })

      // Assert — one navigation, to the bare app root carrying the failure
      await waitFor(() => {
        expect(replaceLocation).toHaveBeenCalledTimes(1)
      })
      const target = new URL(replaceLocation.mock.calls[0]?.[0] ?? '')
      expect(`${target.origin}${target.pathname}`).toBe(`${window.location.origin}/importer/`)
      expect([...target.searchParams.keys()]).toStrictEqual(['launchError'])
      expect(decodeLaunchError(target.searchParams.get('launchError') ?? '')).toStrictEqual(
        Option.some({
          error: 'AuthorizeFailed',
          message:
            'Could not reach https://banting.wildflowerhealth.io. Check the URL and that the ' +
            'server allows this app. (Failed to fetch)',
          iss: 'https://banting.wildflowerhealth.io',
        })
      )
    })

    describe('whose server advertises an unusable authorization endpoint', () => {
      const assignMock = vi.fn<(url: string) => void>()

      beforeEach(() => {
        // The server advertises a `javascript:` authorize endpoint; the page's
        // `assign` records any navigation
        fakeServer.smartConfiguration = () =>
          Promise.resolve(
            Response.json(
              smartConfigurationOf({ authorization_endpoint: 'javascript:alert(document.domain)' })
            )
          )
        setUrl(`/importer/${EHR_LAUNCH}`)
        vi.stubGlobal(
          'location',
          Object.assign(new URL(window.location.href), { assign: assignMock })
        )
      })

      afterEach(() => {
        vi.unstubAllGlobals()
      })

      it('should land on the app root with the reason as its arrival problem, not on the endpoint', async () => {
        // Arrange
        const replaceLocation = vi.fn<(url: string) => void>()

        // Act — the launch page starts the launch
        renderShell({ replaceLocation })

        // Assert — no navigation to the endpoint; one to the bare app root
        await waitFor(() => {
          expect(replaceLocation).toHaveBeenCalledTimes(1)
        })
        expect(assignMock).not.toHaveBeenCalled()
        const target = new URL(replaceLocation.mock.calls[0]?.[0] ?? '')
        expect(`${target.origin}${target.pathname}`).toBe(`${window.location.origin}/importer/`)

        // Act — the app root the launch page sent the reader to
        cleanup()
        vi.unstubAllGlobals()
        setUrl(`${target.pathname}${target.search}`)
        renderShell({})

        // Assert — the menu says why, with the retry right there
        expect(arrivalProblem()).toBe(
          'Could not start the SMART launch. Cannot sign in to https://banting.wildflowerhealth.io. ' +
            'The server’s SMART configuration does not advertise a usable authorization_endpoint ' +
            'and token_endpoint over https (or loopback).'
        )
      })
    })

    it('should leave for the bare app root when restored from the back-forward cache', async () => {
      // Arrange — the launch has left for the authorization server
      const replaceLocation = vi.fn<(url: string) => void>()
      setUrl(`/importer/${EHR_LAUNCH}`)
      renderShell({ replaceLocation })
      await waitFor(() => {
        expect(discoveryRequests()).toHaveLength(1)
      })

      // Act — an ordinary `pageshow` (a fresh load) is not a restore
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }))

      // Assert
      expect(replaceLocation).not.toHaveBeenCalled()

      // Act — Back from the authorization server restores the page
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))

      // Assert — a plain visit to the app root, and the spent launch not reused
      expect(replaceLocation.mock.calls).toStrictEqual([[`${window.location.origin}/importer/`]])
      expect(redirectForLaunchRequestSpy).toHaveBeenCalledTimes(1)
    })

    it.each([
      { case: 'a callback', search: `${EHR_LAUNCH}&code=abc&state=xyz`, expectApp: true },
      {
        case: 'an OAuth error return',
        search: `${EHR_LAUNCH}&error=access_denied`,
        expectApp: false,
      },
      { case: 'a lone launch', search: '?launch=xyz', expectApp: false },
    ])('should not start a launch on $case', ({ search, expectApp }) => {
      // Arrange
      setUrl(`/${search}`)

      // Act
      renderShell({})

      // Assert — the callback or the landing, and no authorize
      expect(screen.queryByTestId('app') !== null).toBe(expectApp)
      expect(screen.queryByTestId('connect-menu-stub') !== null).toBe(!expectApp)
      expect(redirectForLaunchRequestSpy).not.toHaveBeenCalled()
    })
  })

  it('should not authorize before the visitor answers, and authorize once after', async () => {
    // Arrange — a first visit: no stored answer, under StrictMode
    setUrl(`/${EHR_LAUNCH}`)
    renderShell({ app: 'importer' })

    // Assert — the dialog alone, and the launch not yet spent
    expect(openDialog()).not.toBeNull()
    expect(screen.queryByText('Loading…')).toBeNull()
    expect(redirectForLaunchRequestSpy).not.toHaveBeenCalled()

    // Act
    answerDialog({ crashReports: true, performance: false })

    // Assert — telemetry tagged for the launch, then one authorize
    await waitFor(() => {
      expect(discoveryRequests()).toHaveLength(1)
    })
    expect(redirectForLaunchRequestSpy).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Loading…')).toBeDefined()
    expect(initConsentedTelemetryMock.mock.calls[0]?.[0].tags).toStrictEqual({
      app: TELEMETRY.app,
      launch: 'launching',
    })
  })
})

describe('SmartAppRoot telemetry consent', () => {
  describe.each([
    { branch: 'launched', search: SIGN_IN_RETURN },
    { branch: 'standalone', search: '' },
  ])('on the $branch branch', ({ branch, search }) => {
    it('should show only the consent dialog, and start nothing, until the visitor answers', () => {
      // Arrange — a failed launch to report, were anything allowed to report it
      setUrl(`/?launchError=${FAILED_LAUNCH}`)

      // Act
      renderShell({ search })

      // Assert — the dialog alone: no app, no connect menu, no status control
      expect(openDialog()).not.toBeNull()
      expect(screen.queryByTestId('app')).toBeNull()
      expect(screen.queryByTestId('connect-menu-stub')).toBeNull()
      expect(screen.queryByRole('button', { name: STATUS_CONTROL_NAME })).toBeNull()
      expect(initConsentedTelemetryMock).not.toHaveBeenCalled()
      expect(captureExceptionMock).not.toHaveBeenCalled()
      expect(setFhirServerHostMock).not.toHaveBeenCalled()
    })

    it('should start telemetry with the app’s DSN and tags once the visitor says yes', () => {
      // Arrange
      renderShell({ search })

      // Act
      answerDialog({ crashReports: true, performance: false })

      // Assert
      expect(initConsentedTelemetryMock).toHaveBeenCalledTimes(1)
      const [{ consent, config, tags }] = initConsentedTelemetryMock.mock.calls[0]
      expect(consent).toMatchObject({ crashReports: true, performance: false })
      expect(config.sentry.dsn).toBe(TELEMETRY.dsn)
      expect(config.otel.serviceName).toBe(TELEMETRY.app)
      expect(tags).toStrictEqual({
        app: TELEMETRY.app,
        launch: branch,
      })
    })

    it('should show the status control, and reopen the dialog from it', () => {
      // Arrange
      storeConsent({ crashReports: false, performance: true })
      renderShell({ search })
      expect(openDialog()).toBeNull()

      // Act
      fireEvent.click(screen.getByRole('button', { name: STATUS_CONTROL_NAME }))

      // Assert
      expect(openDialog()).not.toBeNull()
    })
  })

  it('should put the status control at the end of the brand bar when launched', () => {
    // Arrange
    storeConsent({ crashReports: false, performance: false })

    // Act
    renderShell({ search: SIGN_IN_RETURN })

    // Assert — in the banner, outside the link home
    const banner = brandBar()
    const control = within(banner).getByRole('button', { name: STATUS_CONTROL_NAME })
    expect(within(banner).getByRole('link', { name: 'Wildflower, home' }).contains(control)).toBe(
      false
    )
  })

  it('should put the status control between the landing and the footer when standalone', () => {
    // Arrange
    storeConsent({ crashReports: false, performance: false })

    // Act
    renderShell({ search: '' })

    // Assert
    const control = screen.getByRole('button', { name: STATUS_CONTROL_NAME })
    expect(screen.getByRole('main').contains(control)).toBe(false)
    expect(screen.getByRole('contentinfo').contains(control)).toBe(false)
  })

  it('should report the launch failure the page arrived with once telemetry starts, and only once', () => {
    // Arrange
    initConsentedTelemetryMock.mockReturnValue(true)
    setUrl(`/?launchError=${FAILED_LAUNCH}`)
    renderShell({})

    // Act — answer, then reopen and answer again
    answerDialog({ crashReports: true, performance: false })
    fireEvent.click(screen.getByRole('button', { name: STATUS_CONTROL_NAME }))
    answerDialog({ crashReports: true, performance: true })

    // Assert
    expect(initConsentedTelemetryMock).toHaveBeenCalledTimes(2)
    expect(captureExceptionMock).toHaveBeenCalledTimes(1)
    const [reported, hint] = captureExceptionMock.mock.calls[0]
    expect(reported instanceof Error ? reported.message : reported).toContain('Failed to fetch')
    expect(hint).toStrictEqual({ tags: { source: 'launch-error' } })
  })

  it('should not report the launch failure when the answer starts no telemetry', () => {
    // Arrange — `initConsentedTelemetry` starts nothing (both switches off)
    setUrl(`/?launchError=${FAILED_LAUNCH}`)
    renderShell({})

    // Act
    answerDialog({ crashReports: false, performance: false })

    // Assert
    expect(initConsentedTelemetryMock).toHaveBeenCalledTimes(1)
    expect(captureExceptionMock).not.toHaveBeenCalled()
  })

  it('should tag events with the FHIR server’s host once the handshake completes', async () => {
    // Arrange
    initConsentedTelemetryMock.mockReturnValue(true)
    storeConsent({ crashReports: true, performance: false })
    await arriveFromSignIn(FHIR_SERVER_URL)

    // Act
    renderShell({ children: <HandshakeProbe seen={[]} /> })

    // Assert
    await waitFor(() => {
      expect(setFhirServerHostMock).toHaveBeenCalledWith('fhir.example:8443')
    })
    expect(setFhirServerHostMock).toHaveBeenCalledTimes(1)
  })

  it('should not tag the FHIR server’s host when the answer starts no telemetry', async () => {
    // Arrange
    storeConsent({ crashReports: false, performance: false })
    await arriveFromSignIn(FHIR_SERVER_URL)
    const seen: QueryClient[] = []

    // Act
    renderShell({ children: <HandshakeProbe seen={seen} /> })

    // Assert — the handshake completes, and still nothing is tagged
    await waitFor(() => {
      expect(seen[0].getQueryCache().getAll()[0]?.state.status).toBe('success')
    })
    expect(setFhirServerHostMock).not.toHaveBeenCalled()
  })

  it('should report a render error in the app, with its component stack', () => {
    // Arrange
    vi.spyOn(console, 'error').mockImplementation(() => {})
    storeConsent({ crashReports: true, performance: false })
    const renderFailure = new Error('the app failed to render')

    // Act
    renderShell({ search: SIGN_IN_RETURN, children: <Throws error={renderFailure} /> })

    // Assert — reported, and the boundary's fallback shown under the brand bar
    expect(captureExceptionMock).toHaveBeenCalledTimes(1)
    const [reported, hint] = captureExceptionMock.mock.calls[0]
    expect(reported).toBe(renderFailure)
    expect(hint?.extra?.componentStack).toContain('Throws')
    expect(screen.getByRole('button', { name: STATUS_CONTROL_NAME })).toBeDefined()
  })

  it('should exchange the SMART code only after the visitor answers, and exactly once', async () => {
    // Arrange — a first visit to the launched branch, under StrictMode
    await arriveFromSignIn(FHIR_SERVER_URL)
    const seen: QueryClient[] = []
    renderShell({ children: <HandshakeProbe seen={seen} /> })
    expect(tokenRequests()).toHaveLength(0)

    // Act
    answerDialog({ crashReports: true, performance: false })

    // Assert
    await waitFor(() => {
      expect(seen[0].getQueryCache().getAll()[0]?.state.status).toBe('success')
    })
    expect(tokenRequests()).toHaveLength(1)
  })

  it('should leave a failed handshake to be reported as the launch failure it redirects to', async () => {
    // Arrange — the app sends a failed handshake back to the root as
    // `?launchError`, where the page reports it; reporting it here as well
    // would report it twice
    initConsentedTelemetryMock.mockReturnValue(true)
    storeConsent({ crashReports: true, performance: false })
    await arriveFromSignIn(FHIR_SERVER_URL)
    fakeServer.tokenResponse = { error: 'invalid_grant' }
    const seen: QueryClient[] = []

    // jsdom cannot follow the gate's redirect to the app root, and says so
    vi.spyOn(console, 'error').mockImplementation(() => {})

    // Act
    renderShell({ children: <HandshakeProbe seen={seen} /> })

    // Assert
    expect(await screen.findByText(/invalid_grant/)).toBeDefined()
    expect(captureExceptionMock).not.toHaveBeenCalled()
  })

  it('should report, without the URL, a FHIR server URL that does not parse, redact it, and tag it as no host', async () => {
    // Arrange
    initConsentedTelemetryMock.mockReturnValue(true)
    storeConsent({ crashReports: true, performance: false })
    await arriveFromSignIn('banting.example')

    // Act
    renderShell({ children: <HandshakeProbe seen={[]} /> })

    // Assert
    await waitFor(() => {
      expect(captureExceptionMock).toHaveBeenCalledTimes(1)
    })
    const [reported, hint] = captureExceptionMock.mock.calls[0]
    expect(reported instanceof Error ? reported.message : reported).toBe(
      "The SMART handshake's FHIR server is not a URL"
    )
    expect(hint).toStrictEqual({ tags: { source: 'fhir-server-host' } })
    expect(setFhirServerHostMock).toHaveBeenCalledWith(null)
    expect(redactServerHostMock).toHaveBeenCalledExactlyOnceWith('banting.example')
  })

  it('should report a render error in the connect menu, keeping the page around it', () => {
    // Arrange
    vi.spyOn(console, 'error').mockImplementation(() => {})
    storeConsent({ crashReports: true, performance: false })
    const renderFailure = new Error('the connect menu failed to render')
    connectMenuRenderFailure.current = renderFailure

    // Act
    renderShell({ search: '' })

    // Assert — reported; the fallback sits under the app's h1, beside the
    // status control and the footer
    expect(captureExceptionMock).toHaveBeenCalledTimes(1)
    expect(captureExceptionMock.mock.calls[0][0]).toBe(renderFailure)
    expect(
      within(screen.getByRole('main')).getByRole('heading', {
        level: 2,
        name: 'Something went wrong',
      })
    ).toBeDefined()
    expect(screen.getByRole('button', { name: STATUS_CONTROL_NAME })).toBeDefined()
    expect(screen.queryByRole('contentinfo')).not.toBeNull()
  })

  describe('with a shared VITE_SENTRY_DSN in the build', () => {
    const SHARED_DSN = 'https://shared@sentry.example/1'

    it.each([
      { case: 'its own DSN', appDsn: TELEMETRY.dsn },
      { case: 'no DSN of its own', appDsn: '' },
    ])('should hand telemetry the app’s DSN when the app has $case', ({ appDsn }) => {
      // Arrange
      vi.stubEnv('VITE_SENTRY_DSN', SHARED_DSN)
      storeConsent({ crashReports: true, performance: true })

      // Act
      render(
        <SmartAppRoot
          app="medications"
          registration={REGISTRATION}
          telemetry={{ dsn: appDsn, app: TELEMETRY.app }}
          search=""
        >
          <div data-testid="app" />
        </SmartAppRoot>
      )

      // Assert — the per-app value wins, even empty
      expect(initConsentedTelemetryMock).toHaveBeenCalledTimes(1)
      expect(initConsentedTelemetryMock.mock.calls[0][0].config.sentry.dsn).toBe(appDsn)
    })
  })

  it('should report a failed query on the client it provides', async () => {
    // Arrange
    storeConsent({ crashReports: true, performance: false })
    const readFailure = new Error('401 Unauthorized')

    // Act
    renderShell({ search: SIGN_IN_RETURN, children: <FailingRead error={readFailure} /> })

    // Assert
    await waitFor(() => {
      expect(captureExceptionMock).toHaveBeenCalledWith(readFailure, { tags: { source: 'query' } })
    })
  })
})

// Helpers

/** The arrival problem the stubbed connect menu was handed, if any. */
function arrivalProblem(): string | null {
  return screen.getByTestId('connect-menu-stub').getAttribute('data-arrival-problem')
}

/**
 * The brand bar of the launched page. The titled column's `<header>` comes
 * after it: inside a `<main>` it is no banner to a browser, but the query
 * finds it too.
 */
function brandBar(): HTMLElement {
  const [bar] = screen.getAllByRole('banner')
  if (bar === undefined) throw new Error('the page has no brand bar')
  return bar
}

/** Points jsdom's location at `url` (a path plus optional query). */
function setUrl(url: string): void {
  window.history.replaceState({}, '', url)
}

/** The shell around a stub app, with the test's registration unless given another. */
function Shell({
  search,
  registration = REGISTRATION,
}: {
  readonly search?: string
  readonly registration?: typeof REGISTRATION
}): JSX.Element {
  return (
    <SmartAppRoot
      app="medications"
      registration={registration}
      telemetry={TELEMETRY}
      search={search}
    >
      <div data-testid="app" />
    </SmartAppRoot>
  )
}

/** Render the shell under StrictMode, as an app's `main.tsx` does. */
function renderShell({
  app = 'medications',
  columnClassName,
  basepath,
  search,
  replaceLocation,
  children = <div data-testid="app" />,
}: {
  readonly app?: AppSectionId
  readonly columnClassName?: string
  readonly basepath?: string
  readonly search?: string
  readonly replaceLocation?: (url: string) => void
  readonly children?: JSX.Element
}): void {
  render(
    <StrictMode>
      <SmartAppRoot
        app={app}
        columnClassName={columnClassName}
        registration={REGISTRATION}
        telemetry={TELEMETRY}
        basepath={basepath}
        search={search}
        replaceLocation={replaceLocation}
      >
        {children}
      </SmartAppRoot>
    </StrictMode>
  )
}

/** Stores a current answer, as a returning visitor has one. */
function storeConsent(switches: Pick<TelemetryConsent, 'crashReports' | 'performance'>): void {
  writeConsent(window.localStorage, {
    version: TELEMETRY_CONSENT_COPY.version,
    decidedAt: '2026-09-29T12:00:00.000Z',
    ...switches,
  })
}

/** Sets the dialog's switches to `switches` and presses Continue. */
function answerDialog(switches: Pick<TelemetryConsent, 'crashReports' | 'performance'>): void {
  for (const [label, wanted] of [
    [TELEMETRY_CONSENT_COPY.crashReports.label, switches.crashReports],
    [TELEMETRY_CONSENT_COPY.performance.label, switches.performance],
  ] as const) {
    const toggle = screen.getByRole<HTMLInputElement>('switch', { name: label })
    if (toggle.checked !== wanted) fireEvent.click(toggle)
  }
  fireEvent.click(screen.getByRole('button', { name: TELEMETRY_CONSENT_COPY.continueLabel }))
}

/** The consent `<dialog>` while it is open, or `null`. */
function openDialog(): HTMLDialogElement | null {
  return document.querySelector('dialog[open]')
}

/** Throws `error` from render, as a crashing app does. */
function Throws({ error }: { readonly error: Error }): never {
  throw error
}

/** Runs a query on the provided client that fails with `error`. */
function FailingRead({ error }: { readonly error: Error }): null {
  useQuery({ queryKey: ['failing-read'], queryFn: () => Promise.reject(error), retry: false })
  return null
}

/**
 * jsdom has no native `<dialog>`: `showModal` and `close` are modelled as the
 * `open` attribute, and the original descriptors are put back after each test.
 */
const dialogMethodDescriptors = (['showModal', 'close'] as const).map(
  (method) =>
    [method, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, method)] as const
)

function stubDialogModality(): void {
  HTMLDialogElement.prototype.showModal = function showModalByAttribute(this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function closeByAttribute(this: HTMLDialogElement) {
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
}

function restoreDialogModality(): void {
  for (const [method, descriptor] of dialogMethodDescriptors) {
    if (descriptor === undefined) Reflect.deleteProperty(HTMLDialogElement.prototype, method)
    else Object.defineProperty(HTMLDialogElement.prototype, method, descriptor)
  }
}

/** The fake server's SMART configuration, `overrides` replacing its fields. */
function smartConfigurationOf(overrides: Readonly<Record<string, string>>): unknown {
  return {
    authorization_endpoint: 'https://fhir.example:8443/oauth/authorize',
    token_endpoint: TOKEN_ENDPOINT,
    code_challenge_methods_supported: ['S256'],
    ...overrides,
  }
}

/** Answer the page's `fetch` from {@link fakeServer}, recording every URL asked for. */
function stubFakeServerFetch(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((input) => {
      const url = input instanceof Request ? input.url : String(input)
      fakeServer.requestedUrls.push(url)
      return url.endsWith('/.well-known/smart-configuration')
        ? fakeServer.smartConfiguration()
        : Promise.resolve(Response.json(fakeServer.tokenResponse))
    })
  )
}

/** The fake server's SMART configuration requests so far: one per launch started. */
function discoveryRequests(): string[] {
  return fakeServer.requestedUrls.filter((url) => url.endsWith('/.well-known/smart-configuration'))
}

/** The fake server's token requests so far: one per code redeemed. */
function tokenRequests(): string[] {
  return fakeServer.requestedUrls.filter((url) => url === TOKEN_ENDPOINT)
}

/**
 * Put the page where a sign-in to `serverUrl` returns: start one for real (its
 * navigation stubbed out), then land on the app root with the code and state
 * the authorization server would send back. Returns that state.
 */
async function arriveFromSignIn(serverUrl: string): Promise<string> {
  const assign = vi.fn<(url: string) => void>()
  vi.stubGlobal('location', Object.assign(new URL(window.location.href), { assign }))
  await Effect.runPromise(
    Effect.provide(
      redirectToSignIn(
        {
          ...REGISTRATION,
          fhirBaseUrl: decodeFhirBaseUrl(serverUrl),
          redirectUri: `${window.location.origin}/`,
        },
        undefined
      ),
      smartSignInLayer(window)
    )
  )
  vi.unstubAllGlobals()
  stubFakeServerFetch()
  const state = new URL(assign.mock.calls[0]?.[0] ?? '').searchParams.get('state') ?? ''
  setUrl(`/?code=abc&state=${state}`)
  fakeServer.requestedUrls.length = 0
  return state
}

/** Completes the sign-in under the app's gate, and records the client it was provided. */
function HandshakeProbe({ seen }: { readonly seen: QueryClient[] }): JSX.Element {
  seen.push(useQueryClient())
  return (
    <SmartHandshakeGate connecting={<p>Connecting…</p>}>
      {() => <p>Signed in</p>}
    </SmartHandshakeGate>
  )
}
