import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import type * as SmartModule from '@wildflowerhealthio/fhir-r4-react/smart'
import type { SmartHandshake } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  stubConnection,
  stubFhirServer,
} from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { ReturnTarget } from '@wildflowerhealthio/pebble-configuration'
import { Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  ADA,
  chosenLiftersStarting,
  liftersServer,
  type LiftersServer,
  OPENED_WEIGHTS,
  seedStartedLifter,
} from './lifters-server.test-helpers.ts'

/**
 * The sign-in's return. `App` is driven through a stubbed handshake; the
 * runtime the gate builds goes out over the test's stub server, so the page
 * past the handshake reads exactly as in production. The page's own cases are
 * in `session-page.test.tsx`.
 */

const { handshakeMock, signedInTo } = vi.hoisted(() => ({
  handshakeMock: vi.fn<() => SmartHandshake>(),
  signedInTo: { liftersOn: undefined as LiftersServer | undefined },
}))
vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async (importOriginal) => {
  const actual = await importOriginal<typeof SmartModule>()
  return {
    ...actual,
    useSmartHandshake: () => handshakeMock(),
    useRedirectToRootOnFailure: (): void => undefined,
    smartRuntimeFor: (
      connection: SmartModule.SmartConnection,
      transport = (signedInTo.liftersOn?.server ?? stubFhirServer({})).transport
    ) => actual.smartRuntimeFor(connection, transport),
  }
})

const { RootArrival, SmartHandshake: SmartHandshakeOf } =
  await import('@wildflowerhealthio/fhir-r4-react/smart')
const { SignInLandingContext } = await import('@wildflowerhealthio/smart-app-react')
const { App } = await import('./app.tsx')

beforeEach(() => {
  handshakeMock.mockReset()
  signedInTo.liftersOn = undefined
})

afterEach(() => {
  cleanup()
})

/** Renders `App` as a sign-in's return, under a retry-free query client. */
const renderApp = (): void => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <SignInLandingContext
        value={{
          arrival: RootArrival.SignInReturn({ code: 'abc', state: 'xyz' }),
          registration: { clientId: 'watch-lifts', scope: 'openid' },
          appRootRedirectUri: `${window.location.origin}/`,
          onSignedIn: () => undefined,
        }}
      >
        <App
          page={{
            returnTargets: {
              rememberFrom: (): void => undefined,
              recall: () => ReturnTarget.decode(ReturnTarget.DEFAULT),
            },
            openedWeights: { rememberFrom: (): void => undefined, recall: () => OPENED_WEIGHTS },
            chosenLifters: chosenLiftersStarting(['ada']),
            navigate: (): void => undefined,
          }}
        />
      </SignInLandingContext>
    </QueryClientProvider>
  )
}

describe('App', { timeout: 30_000 }, () => {
  it('should show the connecting state while the handshake is in flight', () => {
    // Arrange
    handshakeMock.mockReturnValue(SmartHandshakeOf.Connecting())

    // Act
    renderApp()

    // Assert
    expect(screen.getByText('Connecting…')).toBeDefined()
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  })

  it("should open the session page on the server the sign-in returned from, reading the chosen lifter's workout", async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    signedInTo.liftersOn = liftersOn
    handshakeMock.mockReturnValue(
      SmartHandshakeOf.Ready({
        connection: stubConnection({ accessToken: Option.some('lifters-token') }),
      })
    )

    // Act
    renderApp()

    // Assert
    expect(await screen.findByRole('heading', { level: 1, name: 'WatchLifts' })).toBeDefined()
    expect(
      await screen.findByRole('heading', { name: 'Ada Lovelace: A' }, { timeout: 10_000 })
    ).toBeDefined()
    expect(
      liftersOn.server.requests.every(
        (request) => request.headers['authorization'] === 'Bearer lifters-token'
      )
    ).toBe(true)
  })
})
