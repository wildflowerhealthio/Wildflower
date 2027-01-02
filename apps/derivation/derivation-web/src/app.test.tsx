import type { HttpClient } from '@effect/platform'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type * as SmartReads from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  RootArrival,
  SmartHandshake,
  type SignInLanding,
  type SmartConnection,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  answerJson,
  bundleOf,
  stubConnection,
  stubFhirServer,
  type StubAnswers,
} from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { SignInLandingContext } from '@wildflowerhealthio/smart-app-react'
import { type Layer, Option } from 'effect'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vite-plus/test'

// Only the handshake is stubbed: the patient reads are the real
// `fhir-r4-react/smart` ones, on the runtime the real gate builds, over a stub
// transport that answers from a table of FHIR responses.
const { handshakeMock, launchTransport } = vi.hoisted(() => ({
  handshakeMock: vi.fn<() => SmartHandshake>(),
  launchTransport: { current: undefined as Layer.Layer<HttpClient.HttpClient> | undefined },
}))
vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async (importOriginal) => {
  const actual: typeof SmartReads = await importOriginal()
  return {
    ...actual,
    useSmartHandshake: () => handshakeMock(),
    useRedirectToRootOnFailure: () => undefined,
    smartRuntimeFor: (connection: SmartConnection, transport = launchTransport.current) =>
      actual.smartRuntimeFor(connection, transport),
  }
})

const { App } = await import('./app.tsx')

const patientWire = {
  resourceType: 'Patient',
  id: 'p1',
  name: [{ given: ['Ada'], family: 'Lovelace' }],
  birthDate: '1815-12-10',
}

/** The server's one patient, by id and on the picker's list, who has no sleep spans and nothing saved. */
const patientResponses: StubAnswers = {
  'Patient/p1': answerJson(patientWire),
  'Patient?': answerJson(bundleOf([patientWire])),
  'Observation?': answerJson(bundleOf([])),
}

/** A completed handshake with no patient in context, reading from `patientResponses`. */
const launchWithoutPatient = (): void => {
  launchTransport.current = stubFhirServer(patientResponses).transport
  handshakeMock.mockReturnValue(
    SmartHandshake.Ready({ connection: stubConnection({ launchPatientId: Option.none() }) })
  )
}

/** The sign-in the app root hands the app: a return to the app root. */
const SIGN_IN_LANDING: SignInLanding = {
  arrival: RootArrival.SignInReturn({ code: 'abc', state: 'xyz', iss: Option.none() }),
  registration: { clientId: 'derivation', scope: 'launch' },
  appRootRedirectUri: `${window.location.origin}/`,
  onSignedIn: () => undefined,
}

/** Render `App` under StrictMode over a retry-free client, on the sign-in landing, at the root. */
const renderApp = (): void => {
  const history = createBrowserHistory()
  onTestFinished(() => {
    history.destroy()
  })
  render(
    <StrictMode>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <SignInLandingContext value={SIGN_IN_LANDING}>
          <App page={{ basepath: '/', history }} />
        </SignInLandingContext>
      </QueryClientProvider>
    </StrictMode>
  )
}

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  cleanup()
  handshakeMock.mockReset()
})

describe('App', () => {
  it('should draw the loading line alone while the handshake is still connecting', () => {
    // Arrange
    handshakeMock.mockReturnValue(SmartHandshake.Connecting())

    // Act
    renderApp()

    // Assert — no title or wrapper of its own: those are the app root's
    // titled column, where the launch page's line already was
    const loadingLine = screen.getByText('Loading…')
    expect(loadingLine.parentElement?.childElementCount).toBe(1)
    expect(loadingLine.parentElement?.parentElement).toBe(document.body)
  })

  it('should open the patient picker when the launch names no patient', async () => {
    launchWithoutPatient()

    renderApp()

    expect(await screen.findByRole('button', { name: /Ada Lovelace/ })).toBeDefined()
    expect(window.location.pathname).toBe('/patients')
  })

  it("should open the patient's rules once a patient is chosen", async () => {
    launchWithoutPatient()
    renderApp()

    fireEvent.click(await screen.findByRole('button', { name: /Ada Lovelace/ }))

    expect(await screen.findByText('Ada Lovelace · born 1815-12-10')).toBeDefined()
    expect(await screen.findByRole('link', { name: 'Sleep each day' })).toBeDefined()
    expect(window.location.pathname).toBe('/patients/p1')
  })

  it('should say a patient must be picked when All patients is chosen', async () => {
    launchWithoutPatient()
    renderApp()

    fireEvent.click(await screen.findByRole('button', { name: /All patients/ }))

    expect(
      await screen.findByText(
        "Each rule works on one person's record. Change the patient to one person to see what their rules make and what is saved on the server."
      )
    ).toBeDefined()
    expect(screen.queryByRole('link', { name: 'Sleep each day' })).toBeNull()
    expect(window.location.pathname).toBe('/rules')
  })
})
