import { HttpClient, HttpClientResponse, UrlParams } from '@effect/platform'
import type { HttpClientRequest } from '@effect/platform'
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'
import { Effect, Layer, Option } from 'effect'
import { type JSX, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

import { BROWSER_SESSION_HEADER, browserSessionRunner } from '../browser-session.ts'
import { ConsentPage } from './consent-page.tsx'

/**
 * The consent page against a stub server: every request goes through the real
 * runner, client and decoders, over a transport that answers like the
 * authorization server and the FHIR server do, so the tests see exactly what
 * the page reads, sends and leaves for.
 */

const SERVER_ORIGIN = 'https://fleming.relay.example'
const WAIT_PAGE = new URL(`${SERVER_ORIGIN}/oauth/authorize/req-1/wait`)

/**
 * A request the stub server saw: its method, path, query, JSON body, and the
 * session it asked the server for (`Wildflower-Session`).
 */
interface SeenRequest {
  readonly method: string
  readonly path: string
  readonly query: string
  readonly body: unknown
  readonly session: string | undefined
}

/**
 * How the stub server answers one request, by method and path: a JSON `body`,
 * or a `text` body sent as it is (none for a `204`).
 */
type Reply =
  | { readonly status: number; readonly body: unknown }
  | { readonly status: number; readonly text: string }

/** A reply at once, or one the test holds back. */
type Answer = (request: SeenRequest) => Reply | Promise<Reply>

let seen: SeenRequest[] = []
let answer: Answer = () => ({ status: 404, body: {} })

const bodyOf = (request: HttpClientRequest.HttpClientRequest): unknown =>
  request.body._tag === 'Uint8Array'
    ? JSON.parse(new TextDecoder().decode(request.body.body))
    : undefined

/** The web response for `reply`: no body for a `204`, else its text or JSON. */
const responseTo = (reply: Reply): Response => {
  if (reply.status === 204) return new Response(null, { status: 204 })
  if ('text' in reply) {
    return new Response(reply.text, {
      status: reply.status,
      headers: { 'content-type': 'text/plain' },
    })
  }
  return new Response(JSON.stringify(reply.body), {
    status: reply.status,
    headers: { 'content-type': 'application/json' },
  })
}

const stubServer: Layer.Layer<HttpClient.HttpClient> = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) => {
    const url = new URL(request.url)
    const seenRequest: SeenRequest = {
      method: request.method,
      path: url.pathname,
      query: UrlParams.toString(request.urlParams),
      body: bodyOf(request),
      session: request.headers[BROWSER_SESSION_HEADER.name.toLowerCase()],
    }
    seen.push(seenRequest)
    return Effect.promise(async () =>
      HttpClientResponse.fromWeb(request, responseTo(await answer(seenRequest)))
    )
  })
)

/**
 * The pending request the stub server holds for `scopes`, read by a browser
 * lacking `missingApprovalScopes` (none by default).
 */
const consentFor = (
  scopes: readonly string[],
  missingApprovalScopes: readonly string[] = []
): Record<string, unknown> => ({
  id: 'req-1',
  clientId: 'fitbit-sync',
  clientName: 'Fitbit Sync',
  scopes,
  redirectUri: 'https://app.example/cb',
  preApprovedScopes: [],
  launchBoundPatient: null,
  registration: { status: 'registered' },
  missingApprovalScopes,
  standingPatientAccess: null,
})

/** A stub server holding `consent`, deciding with `decision`, and finding `patients`. */
const serverHolding =
  (consent: unknown, decision: unknown, patients: unknown = { resourceType: 'Bundle' }): Answer =>
  (request) => {
    if (request.path === '/authorization/oauth-consents/req-1') {
      return { status: 200, body: consent }
    }
    if (request.path === '/authorization/oauth-consents/req-1/ask-owner') {
      return { status: 204, body: null }
    }
    if (request.path.startsWith('/authorization/oauth-consents/req-1/')) {
      return { status: 200, body: decision }
    }
    if (request.path === '/Patient') return { status: 200, body: patients }
    return { status: 404, body: {} }
  }

const leaveFor = vi.fn<(destination: URL) => void>()
const goBack = vi.fn<() => void>()

beforeEach(() => {
  seen = []
  leaveFor.mockReset()
  goBack.mockReset()
  // jsdom has no scrollIntoView; the card scrolls its error banner into view.
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  focusManager.setFocused(undefined)
})

/** Leave the page's tab and come back to it, so its reads go out again and settle. */
const returnToTab = async (queryClient: QueryClient): Promise<void> => {
  await act(async () => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    // Joins the reads the focus started, rather than sending them again.
    await queryClient.refetchQueries(undefined, { cancelRefetch: false })
    // React Query notifies its observers on the next macrotask.
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

/** How the page was opened: by the browser that made the request, or with `then=back`. */
type OpenedWith = 'no-then' | 'then-back'

const renderPage = (
  openedWith: OpenedWith = 'no-then'
): { readonly user: ReturnType<typeof userEvent.setup>; readonly queryClient: QueryClient } => {
  // A read the page sends again is sent again at once.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })
  const wrapper = ({ children }: { readonly children: ReactNode }): JSX.Element => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  render(
    <ConsentPage
      requestId="req-1"
      runAuthed={browserSessionRunner(SERVER_ORIGIN, stubServer)}
      waitPage={WAIT_PAGE}
      leaveFor={leaveFor}
      goBackOnceDecided={openedWith === 'then-back' ? Option.some(goBack) : Option.none()}
    />,
    { wrapper }
  )
  return { user: userEvent.setup({ delay: null }), queryClient }
}

/** The session each request the stub server received asked for. */
const sessionsAskedFor = (): readonly (string | undefined)[] =>
  seen.map((request) => request.session)

/** The approval bodies the stub server received. */
const approvals = (): readonly unknown[] =>
  seen.filter((request) => request.path.endsWith('/approve')).map((request) => request.body)

describe('ConsentPage — exit', () => {
  test('an approval leaves for the code callback its answer carries', async () => {
    answer = serverHolding(consentFor(['user/Observation.rs']), {
      status: 'approved',
      redirect: 'https://app.example/cb?code=c&state=s',
    })
    const { user } = renderPage()

    await user.click(await screen.findByRole('button', { name: 'Allow access' }))

    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith(new URL('https://app.example/cb?code=c&state=s'))
    })
    expect(screen.getByText('Returning you to the app…')).toBeDefined()
    expect(goBack).not.toHaveBeenCalled()
  })

  test('a denial leaves for the access_denied callback its answer carries', async () => {
    answer = serverHolding(consentFor(['user/Observation.rs']), {
      status: 'denied',
      redirect: 'https://app.example/cb?error=access_denied&state=s',
    })
    const { user } = renderPage()

    await user.click(await screen.findByRole('button', { name: 'Deny' }))

    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith(
        new URL('https://app.example/cb?error=access_denied&state=s')
      )
    })
    expect(
      seen.some((request) => request.path === '/authorization/oauth-consents/req-1/deny')
    ).toBe(true)
    expect(new Set(sessionsAskedFor())).toEqual(new Set([BROWSER_SESSION_HEADER.value]))
  })

  test('the page refuses to leave for a callback that is not http(s)', async () => {
    answer = serverHolding(consentFor(['user/Observation.rs']), {
      status: 'approved',
      redirect: 'javascript:alert(1)',
    })
    const { user } = renderPage()

    await user.click(await screen.findByRole('button', { name: 'Allow access' }))

    expect(
      await screen.findByText('The authorization server returned an unexpected answer.')
    ).toBeDefined()
    expect(leaveFor).not.toHaveBeenCalled()
  })
})

describe("ConsentPage — asking the server's owner", () => {
  test('a browser lacking an approval scope asks the owner: the request is raised on the server, nothing is approved, and the page leaves for the wait page', async () => {
    answer = serverHolding(consentFor(['user/Observation.rs'], ['wildflower/Grant.c']), {
      status: 'approved',
    })
    const { user } = renderPage()

    await user.click(await screen.findByRole('button', { name: "Ask the server's owner" }))

    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith(WAIT_PAGE)
    })
    expect(
      seen.filter((request) => request.method === 'POST').map((request) => request.path)
    ).toEqual(['/authorization/oauth-consents/req-1/ask-owner'])
  })

  test('a request decided meanwhile needs no asking: the page leaves for the wait page', async () => {
    const holding = serverHolding(consentFor(['user/Observation.rs'], ['wildflower/Grant.c']), {
      status: 'approved',
    })
    answer = (request) =>
      request.path === '/authorization/oauth-consents/req-1/ask-owner'
        ? { status: 404, body: { error: 'OAuthConsentNotFound', id: 'req-1' } }
        : holding(request)
    const { user } = renderPage()

    await user.click(await screen.findByRole('button', { name: "Ask the server's owner" }))

    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith(WAIT_PAGE)
    })
  })

  test("asking the owner that fails says so and doesn't leave", async () => {
    const holding = serverHolding(consentFor(['user/Observation.rs'], ['wildflower/Grant.c']), {
      status: 'approved',
    })
    answer = (request) =>
      request.path === '/authorization/oauth-consents/req-1/ask-owner'
        ? { status: 500, text: 'boom' }
        : holding(request)
    const { user } = renderPage()

    await user.click(await screen.findByRole('button', { name: "Ask the server's owner" }))

    expect(
      await screen.findByText(
        "Couldn't ask the server's owner. Approve it on the device running your server instead."
      )
    ).toBeDefined()
    expect(leaveFor).not.toHaveBeenCalled()
  })
})

describe('ConsentPage — then=back', () => {
  test.each([
    [
      'an approval',
      'Allow access',
      'approve',
      'https://app.example/cb?code=c&state=s',
      'Approved. You can close this.',
    ],
    [
      'a denial',
      'Deny',
      'deny',
      'https://app.example/cb?error=access_denied&state=s',
      'Declined. You can close this.',
    ],
  ])(
    '%s says how it went and steps back, without leaving for the callback',
    async (_case, button, decisionPath, callback, decided) => {
      answer = serverHolding(consentFor(['user/Observation.rs']), {
        status: decisionPath === 'approve' ? 'approved' : 'denied',
        redirect: callback,
      })
      const { user } = renderPage('then-back')

      await user.click(await screen.findByRole('button', { name: button }))

      expect(await screen.findByText(decided)).toBeDefined()
      await waitFor(() => {
        expect(goBack).toHaveBeenCalledOnce()
      })
      expect(leaveFor).not.toHaveBeenCalled()
      expect(seen.map((request) => request.path)).toContain(
        `/authorization/oauth-consents/req-1/${decisionPath}`
      )
    }
  )

  test('a page the step left open steps back again on Close', async () => {
    answer = serverHolding(consentFor(['user/Observation.rs']), {
      status: 'approved',
      redirect: 'https://app.example/cb?code=c&state=s',
    })
    const { user } = renderPage('then-back')
    await user.click(await screen.findByRole('button', { name: 'Allow access' }))
    await waitFor(() => {
      expect(goBack).toHaveBeenCalledOnce()
    })

    await user.click(await screen.findByRole('button', { name: 'Close' }))

    expect(goBack).toHaveBeenCalledTimes(2)
  })

  test('a request no longer pending says so and steps back, without the wait page', async () => {
    answer = () => ({ status: 404, body: { error: 'OAuthConsentNotFound', id: 'req-1' } })
    renderPage('then-back')

    expect(
      await screen.findByText(
        'This request was already decided or has expired. You can close this.'
      )
    ).toBeDefined()
    await waitFor(() => {
      expect(goBack).toHaveBeenCalledOnce()
    })
    expect(leaveFor).not.toHaveBeenCalled()
  })

  test('a browser that cannot decide here still goes to the wait page', async () => {
    answer = () => ({ status: 401, body: {} })
    renderPage('then-back')

    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith(WAIT_PAGE)
    })
    expect(goBack).not.toHaveBeenCalled()
  })
})

describe('ConsentPage — a browser that cannot decide here', () => {
  test('no session, as the server answers it (a 401 with no body), goes to the wait page', async () => {
    answer = () => ({ status: 401, text: '' })
    renderPage()

    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith(WAIT_PAGE)
    })
  })

  test('a read that fails some other way says so in plain words', async () => {
    answer = () => ({ status: 500, text: 'not JSON' })
    renderPage()

    expect(
      await screen.findByText(
        "Couldn't read this request. Approve it on the device running your server instead."
      )
    ).toBeDefined()
    expect(screen.queryByText(/JSON/)).toBeNull()
    expect(leaveFor).not.toHaveBeenCalled()
  })

  test.each([
    ['not signed in as the Owner', 401, {}],
    ['signed in without the scope', 403, { error: 'InsufficientScope', missingScopes: [] }],
    ['a request that is no longer pending', 404, { error: 'OAuthConsentNotFound', id: 'req-1' }],
  ])('%s goes to the wait page', async (_case, status, body) => {
    answer = () => ({ status, body })
    renderPage()

    await waitFor(() => {
      expect(leaveFor).toHaveBeenCalledWith(WAIT_PAGE)
    })
    expect(screen.queryByRole('button', { name: 'Allow access' })).toBeNull()
  })
})

describe('ConsentPage — scopes', () => {
  test('unticking a requested scope narrows the approved scopes', async () => {
    answer = serverHolding(consentFor(['user/Observation.rs', 'openid']), {
      status: 'approved',
      redirect: 'https://app.example/cb?code=c&state=s',
    })
    const { user } = renderPage()

    await user.click(await screen.findByRole('switch', { name: /Confirm who you are/ }))
    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    await waitFor(() => {
      expect(approvals()).toEqual([
        {
          approvedScopes: ['user/Observation.rs'],
          patient: null,
          patientLimit: { kind: 'patients', ids: [] },
          acknowledgedRegistrationChange: false,
          acknowledgedPatientAccessWidening: false,
        },
      ])
    })
  })
})

describe('ConsentPage — returning to its tab', () => {
  test('keeps the card and what was unticked when the request fails to be read again', async () => {
    const holding = serverHolding(consentFor(['user/Observation.rs', 'openid']), {
      status: 'approved',
      redirect: 'https://app.example/cb?code=c&state=s',
    })
    answer = holding
    const { user, queryClient } = renderPage()
    await user.click(await screen.findByRole('switch', { name: /Confirm who you are/ }))

    answer = () => ({ status: 500, body: {} })
    await returnToTab(queryClient)
    expect(seen.filter(({ path }) => path === '/authorization/oauth-consents/req-1')).toHaveLength(
      2
    )
    expect(screen.getByRole('button', { name: 'Allow access' })).toBeDefined()

    answer = holding
    await returnToTab(queryClient)
    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    await waitFor(() => {
      expect(approvals()).toEqual([
        {
          approvedScopes: ['user/Observation.rs'],
          patient: null,
          patientLimit: { kind: 'patients', ids: [] },
          acknowledgedRegistrationChange: false,
          acknowledgedPatientAccessWidening: false,
        },
      ])
    })
  })
})

describe('ConsentPage — patient search', () => {
  test('a request that asks for no patient shows no patient search and reads no patients', async () => {
    answer = serverHolding(consentFor(['user/Observation.rs', 'openid']), { status: 'denied' })
    renderPage()

    await screen.findByRole('button', { name: 'Allow access' })

    expect(screen.queryByRole('searchbox', { name: 'Find a patient' })).toBeNull()
    expect(seen.some((request) => request.path === '/Patient')).toBe(false)
  })

  test('a request that asks for launch/patient searches the server by name', async () => {
    answer = serverHolding(
      consentFor(['launch/patient', 'openid']),
      { status: 'approved', redirect: 'https://app.example/cb?code=c&state=s' },
      {
        resourceType: 'Bundle',
        entry: [
          {
            resource: {
              resourceType: 'Patient',
              id: 'pat-1',
              name: [{ given: ['Jordan'], family: 'Lee' }],
            },
          },
          { resource: { resourceType: 'OperationOutcome' } },
        ],
      }
    )
    const { user } = renderPage()

    await user.type(await screen.findByRole('searchbox', { name: 'Find a patient' }), 'Lee')
    await waitFor(() => {
      expect(seen.map((request) => request.query)).toContain('_count=20&_sort=family&name=Lee')
    })
    await user.click(screen.getByRole('button', { name: /No patient/ }))
    await user.click(await screen.findByRole('option', { name: /Jordan Lee/ }))
    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    await waitFor(() => {
      expect(approvals()).toEqual([
        {
          approvedScopes: ['launch/patient', 'openid'],
          patient: 'pat-1',
          patientLimit: { kind: 'patients', ids: ['pat-1'] },
          acknowledgedRegistrationChange: false,
          acknowledgedPatientAccessWidening: false,
        },
      ])
    })
    // The consent read, the search and the approval each act as the Owner,
    // even in a browser signed in to the FHIR web UI too.
    expect(seen.map((request) => request.path)).toEqual(
      expect.arrayContaining([
        '/authorization/oauth-consents/req-1',
        '/Patient',
        '/authorization/oauth-consents/req-1/approve',
      ])
    )
    expect(new Set(sessionsAskedFor())).toEqual(new Set([BROWSER_SESSION_HEADER.value]))
  })

  test("a launch that names its patient reads them by id, lists the server's patients for the limit, and approves for them", async () => {
    const holding = serverHolding(
      { ...consentFor(['patient/Observation.rs']), launchBoundPatient: 'pat-1' },
      { status: 'approved', redirect: 'https://app.example/cb?code=c&state=s' },
      {
        resourceType: 'Bundle',
        entry: [
          {
            resource: {
              resourceType: 'Patient',
              id: 'pat-2',
              name: [{ text: 'Sam Rivera' }],
              birthDate: '1961-11-30',
            },
          },
        ],
      }
    )
    answer = (request) =>
      request.path === '/Patient/pat-1'
        ? {
            status: 200,
            body: {
              resourceType: 'Patient',
              id: 'pat-1',
              name: [{ given: ['Jordan'], family: 'Lee' }],
              birthDate: '1990-04-02',
            },
          }
        : holding(request)
    const { user } = renderPage()

    // The list doesn't reach the launch's patient: their own read names them.
    const launchPatientName = await screen.findByText('Jordan Lee · born 1990-04-02', {
      selector: 'strong',
    })
    expect(launchPatientName.closest('p')?.textContent).toBe(
      'Opened for Jordan Lee · born 1990-04-02'
    )
    expect(
      screen.getByRole<HTMLInputElement>('checkbox', { name: 'Jordan Lee · born 1990-04-02' })
        .checked
    ).toBe(true)
    expect(screen.queryByRole('searchbox', { name: 'Find a patient' })).toBeNull()
    await user.click(await screen.findByRole('checkbox', { name: 'Sam Rivera · born 1961-11-30' }))
    await user.click(screen.getByRole('button', { name: 'Allow access' }))

    await waitFor(() => {
      expect(approvals()).toEqual([
        {
          approvedScopes: ['patient/Observation.rs'],
          patient: 'pat-1',
          patientLimit: { kind: 'patients', ids: ['pat-1', 'pat-2'] },
          acknowledgedRegistrationChange: false,
          acknowledgedPatientAccessWidening: false,
        },
      ])
    })
  })

  test('a launch that names its patient, asking for no patient/ scope, lists no patients', async () => {
    answer = serverHolding(
      { ...consentFor(['launch/patient', 'openid']), launchBoundPatient: 'pat-1' },
      { status: 'denied' }
    )
    renderPage()

    await screen.findByText(/Couldn't read their name/)

    expect(seen.some((request) => request.path === '/Patient')).toBe(false)
  })

  test.each([
    ["the server won't give", { status: 404, body: {} }],
    ['the server answers with no patient', { status: 200, body: { resourceType: 'Basic' } }],
  ])("a launch's patient %s says so by id, at once", async (_case, patientAnswer) => {
    const holding = serverHolding(
      { ...consentFor(['patient/Observation.rs']), launchBoundPatient: 'pat-1' },
      { status: 'denied' }
    )
    answer = (request) => (request.path === '/Patient/pat-1' ? patientAnswer : holding(request))
    renderPage()

    const line = await screen.findByText(/Couldn't read their name/)
    expect(line.textContent).toBe("Opened for the patient pat-1. Couldn't read their name.")
    expect(seen.filter((request) => request.path === '/Patient/pat-1')).toHaveLength(1)
  })

  test("a launch's patient's name is read again after a read the server failed", async () => {
    const holding = serverHolding(
      { ...consentFor(['patient/Observation.rs']), launchBoundPatient: 'pat-1' },
      { status: 'denied' }
    )
    let patientStatus = 500
    answer = (request) => {
      if (request.path !== '/Patient/pat-1') return holding(request)
      const status = patientStatus
      patientStatus = 200
      return {
        status,
        body: {
          resourceType: 'Patient',
          id: 'pat-1',
          name: [{ given: ['Jordan'], family: 'Lee' }],
        },
      }
    }
    renderPage()

    expect(
      (await screen.findByText('Jordan Lee', { selector: 'strong' })).closest('p')?.textContent
    ).toBe('Opened for Jordan Lee')
    expect(seen.filter((request) => request.path === '/Patient/pat-1')).toHaveLength(2)
  })

  test.each([500, 408, 429])(
    "a launch's patient's name that keeps failing (%d) says so by id, after a few reads",
    async (status) => {
      const holding = serverHolding(
        { ...consentFor(['patient/Observation.rs']), launchBoundPatient: 'pat-1' },
        { status: 'denied' }
      )
      answer = (request) =>
        request.path === '/Patient/pat-1' ? { status, body: {} } : holding(request)
      renderPage()

      const line = await screen.findByText(/Couldn't read their name/)
      expect(line.textContent).toBe("Opened for the patient pat-1. Couldn't read their name.")
      expect(seen.filter((request) => request.path === '/Patient/pat-1')).toHaveLength(4)
    }
  )

  test.each([
    ["a launch's patient", 'pat-1', ['patient/Observation.rs']],
    ['a patient to search for', null, ['launch/patient', 'openid']],
  ])(
    "a browser that can't allow the request reads no patient: %s",
    async (_case, launchBoundPatient, scopes) => {
      answer = serverHolding(
        { ...consentFor(scopes, ['user/Observation.rs']), launchBoundPatient },
        { status: 'denied' }
      )
      const { queryClient } = renderPage()

      await screen.findByRole('button', { name: "Ask the server's owner" })
      await returnToTab(queryClient)

      expect(seen.some((request) => request.path.startsWith('/Patient'))).toBe(false)
    }
  )

  test("a launch's patient's name once read stays when a later read fails", async () => {
    const holding = serverHolding(
      { ...consentFor(['patient/Observation.rs']), launchBoundPatient: 'pat-1' },
      { status: 'denied' }
    )
    let patientStatus = 200
    answer = (request) =>
      request.path === '/Patient/pat-1'
        ? {
            status: patientStatus,
            body: {
              resourceType: 'Patient',
              id: 'pat-1',
              name: [{ given: ['Jordan'], family: 'Lee' }],
            },
          }
        : holding(request)
    const { queryClient } = renderPage()
    await screen.findByText('Jordan Lee', { selector: 'strong' })

    patientStatus = 500
    await returnToTab(queryClient)

    expect(seen.filter((request) => request.path === '/Patient/pat-1')).toHaveLength(1 + 1 + 3)
    expect(screen.getByText('Jordan Lee', { selector: 'strong' }).closest('p')?.textContent).toBe(
      'Opened for Jordan Lee'
    )
  })
})

describe('ConsentPage — the patients a limit is chosen from', () => {
  const patient = (id: string, name: string): unknown => ({
    resource: { resourceType: 'Patient', id, name: [{ text: name }] },
  })
  const jordan = patient('pat-1', 'Jordan Lee')
  const sam = patient('pat-2', 'Sam Rivera')
  const holding = serverHolding(consentFor(['patient/Observation.r', 'launch/patient']), {
    status: 'denied',
  })
  const patientReads = (): readonly string[] =>
    seen.filter((request) => request.path === '/Patient').map((request) => request.query)

  test('a window focus reads the request again, and leaves the list as the Owner saw it', async () => {
    answer = (request) =>
      request.path === '/Patient'
        ? { status: 200, body: { resourceType: 'Bundle', entry: [jordan, sam] } }
        : holding(request)
    renderPage()
    await screen.findByRole('checkbox', { name: 'Sam Rivera' })

    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })

    await waitFor(() => {
      expect(
        seen.filter(({ path }) => path === '/authorization/oauth-consents/req-1')
      ).toHaveLength(2)
    })
    expect(patientReads()).toEqual(['_count=20&_sort=family'])
  })

  test("bringing the limit back after a name search waits for the server's patients, not the last matches", async () => {
    let releaseList: (reply: Reply) => void = () => undefined
    let holdsList = false
    answer = (request) => {
      if (request.path !== '/Patient') return holding(request)
      if (request.query.includes('name=Sam')) {
        return { status: 200, body: { resourceType: 'Bundle', entry: [sam] } }
      }
      const list = { status: 200, body: { resourceType: 'Bundle', entry: [jordan, sam] } }
      return holdsList
        ? new Promise<Reply>((resolve) => {
            releaseList = resolve
          })
        : list
    }
    const { user, queryClient } = renderPage()
    await screen.findByRole('checkbox', { name: 'Jordan Lee' })
    // With the patient/ scope off, the optional patient's search shows.
    await user.click(screen.getByRole('button', { name: /^Read$/ }))
    await user.click(screen.getByRole('checkbox', { name: /Read/ }))
    await user.type(screen.getByRole('searchbox', { name: 'Find a patient' }), 'Sam')
    await waitFor(() => {
      expect(queryClient.getQueryData(['authorization-pages', 'patients', 'Sam'])).toBeDefined()
    })
    queryClient.removeQueries({ queryKey: ['authorization-pages', 'patients', ''] })
    holdsList = true

    // Typing in the search closed the statement's list of interactions.
    await user.click(screen.getByRole('button', { name: /not access/ }))
    await user.click(screen.getByRole('checkbox', { name: /Read/ }))

    expect(screen.getByText('Loading patients…')).toBeDefined()
    expect(screen.queryByRole('checkbox', { name: 'Sam Rivera' })).toBeNull()

    releaseList({ status: 200, body: { resourceType: 'Bundle', entry: [jordan, sam] } })
    expect(await screen.findByRole('checkbox', { name: 'Jordan Lee' })).toBeDefined()
  })
})

describe('ConsentPage — patients the app is already allowed for', () => {
  const holding = serverHolding(
    {
      ...consentFor(['patient/Observation.r']),
      standingPatientAccess: {
        patientLimit: { kind: 'patients', ids: ['pat-8', 'pat-9'] },
        scopes: ['patient/Observation.rs'],
      },
    },
    { status: 'denied' }
  )
  const byIdReads = (): readonly string[] =>
    seen.filter((request) => request.query.includes('_id=')).map((request) => request.query)

  test("those the server's list doesn't reach are read by id in one search, for their rows", async () => {
    answer = (request) =>
      request.path === '/Patient' && request.query.includes('_id=')
        ? {
            status: 200,
            body: {
              resourceType: 'Bundle',
              entry: [
                {
                  resource: {
                    resourceType: 'Patient',
                    id: 'pat-9',
                    name: [{ text: 'Rosalind Franklin' }],
                    birthDate: '1920-07-25',
                  },
                },
              ],
            },
          }
        : holding(request)
    renderPage()

    const franklin = await screen.findByRole<HTMLInputElement>('checkbox', {
      name: 'Rosalind Franklin · born 1920-07-25',
    })
    expect(franklin.checked).toBe(true)
    expect(franklin.disabled).toBe(true)
    // One the search doesn't find keeps a row, which says so.
    expect(
      screen.getByRole<HTMLInputElement>('checkbox', {
        name: "pat-8 (couldn't be found or read)",
      }).checked
    ).toBe(true)
    // The sign-in can only be for the one who was found.
    expect(
      screen.getByText('This sign-in is for Rosalind Franklin · born 1920-07-25')
    ).toBeDefined()
    expect(screen.queryByText(/Couldn't read the names/)).toBeNull()
    expect(byIdReads()).toEqual(['_id=pat-8%2Cpat-9&_count=2'])
  })

  test('when that read fails, the card says so, their rows stay under their ids and the sign-in can still be theirs', async () => {
    answer = (request) =>
      request.path === '/Patient' && request.query.includes('_id=')
        ? { status: 403, body: {} }
        : holding(request)
    renderPage()

    const byId = await screen.findByRole<HTMLInputElement>('checkbox', { name: 'pat-9' })
    await waitFor(() => {
      expect(byIdReads().length).toBeGreaterThan(0)
    })

    expect(
      await screen.findByText("Couldn't read the names of the patients already allowed.")
    ).toBeDefined()
    expect(byId.checked).toBe(true)
    expect(screen.getByRole('radiogroup', { name: 'This sign-in is for' })).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()
    // A refusal would come back the same, so it is asked once.
    expect(byIdReads()).toHaveLength(1)
  })

  test('a read that failed is not sent again on a window focus', async () => {
    answer = (request) =>
      request.path === '/Patient' && request.query.includes('_id=')
        ? { status: 403, body: {} }
        : holding(request)
    renderPage()
    await screen.findByText("Couldn't read the names of the patients already allowed.")
    const readsBefore = byIdReads().length

    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await waitFor(() => {
      expect(
        seen.filter(({ path }) => path === '/authorization/oauth-consents/req-1')
      ).toHaveLength(2)
    })

    expect(byIdReads()).toHaveLength(readsBefore)
    expect(screen.getByRole('radiogroup', { name: 'This sign-in is for' })).toBeDefined()
  })

  const franklinFound: Reply = {
    status: 200,
    body: {
      resourceType: 'Bundle',
      entry: [
        {
          resource: { resourceType: 'Patient', id: 'pat-9', name: [{ text: 'Rosalind Franklin' }] },
        },
      ],
    },
  }

  test('a window focus leaves their names as the Owner saw them: they are read once', async () => {
    let byIdReply = franklinFound
    answer = (request) =>
      request.path === '/Patient' && request.query.includes('_id=') ? byIdReply : holding(request)
    renderPage()
    await screen.findByRole('checkbox', { name: 'Rosalind Franklin' })

    // A second read would fail, and say the names couldn't be read beside them.
    byIdReply = { status: 500, body: {} }
    act(() => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await waitFor(() => {
      expect(
        seen.filter(({ path }) => path === '/authorization/oauth-consents/req-1')
      ).toHaveLength(2)
    })

    expect(byIdReads()).toHaveLength(1)
    expect(screen.getByRole('checkbox', { name: 'Rosalind Franklin' })).toBeDefined()
    expect(screen.queryByText(/Couldn't read the names/)).toBeNull()
  })

  describe('when the grant is revoked in another tab while the page is open', () => {
    /** A request launched for Jordan, from an app whose grant holds `patientLimit` until revoked. */
    const serverWithGrant = (patientLimit: unknown): { readonly revokeGrant: () => void } => {
      let standingPatientAccess: unknown = { patientLimit, scopes: ['patient/Observation.rs'] }
      const jordan = { resourceType: 'Patient', id: 'pat-1', name: [{ text: 'Jordan Lee' }] }
      const sam = { resourceType: 'Patient', id: 'pat-2', name: [{ text: 'Sam Rivera' }] }
      answer = (request) => {
        if (request.path === '/Patient/pat-1') return { status: 200, body: jordan }
        if (request.path === '/Patient' && request.query.includes('_id=')) return franklinFound
        return serverHolding(
          {
            ...consentFor(['patient/Observation.r']),
            launchBoundPatient: 'pat-1',
            standingPatientAccess,
          },
          { status: 'approved', redirect: 'https://app.example/cb?code=c&state=s' },
          { resourceType: 'Bundle', entry: [{ resource: jordan }, { resource: sam }] }
        )(request)
      }
      return {
        revokeGrant: () => {
          standingPatientAccess = null
        },
      }
    }

    test('a grant that was for anyone: the card leaves Anyone, and Allow gives the launch patient alone', async () => {
      const { revokeGrant } = serverWithGrant({ kind: 'anyone' })
      const { user, queryClient } = renderPage()
      expect((await screen.findByRole<HTMLInputElement>('radio', { name: 'Anyone' })).checked).toBe(
        true
      )

      revokeGrant()
      await returnToTab(queryClient)

      expect(
        screen.getByRole<HTMLInputElement>('radio', { name: 'Specific patients' }).checked
      ).toBe(true)
      expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Sam Rivera' }).checked).toBe(
        false
      )
      await user.click(screen.getByRole('button', { name: 'Allow access' }))

      await waitFor(() => {
        expect(approvals()).toHaveLength(1)
      })
      expect(approvals()[0]).toMatchObject({
        patient: 'pat-1',
        patientLimit: { kind: 'patients', ids: ['pat-1'] },
      })
    })

    test("a grant for a patient beyond the server's list: their row goes, and Allow doesn't give them", async () => {
      const { revokeGrant } = serverWithGrant({ kind: 'patients', ids: ['pat-9'] })
      const { user, queryClient } = renderPage()
      await screen.findByRole('checkbox', { name: 'Rosalind Franklin' })

      revokeGrant()
      await returnToTab(queryClient)

      expect(screen.queryByRole('checkbox', { name: 'Rosalind Franklin' })).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Allow access' }))

      await waitFor(() => {
        expect(approvals()).toHaveLength(1)
      })
      expect(approvals()[0]).toMatchObject({
        patient: 'pat-1',
        patientLimit: { kind: 'patients', ids: ['pat-1'] },
      })
    })
  })
})
