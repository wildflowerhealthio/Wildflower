import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import type * as SmartModule from '@wildflowerhealthio/fhir-r4-react/smart'
import type { SmartHandshake } from '@wildflowerhealthio/fhir-r4-react/smart'
import { stubConnection } from '@wildflowerhealthio/fhir-r4-react/smart/test-helpers'
import { Effect, Option } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { ADA, liftersServer, seedStartedLifter } from './lifters-server.test-helpers.ts'
import { openedPageWith } from './opened-page.test-helpers.ts'
import { chosenLiftersStarting } from './session-page.test-helpers.ts'

/**
 * The sign-in's return. `App` is driven through a stubbed handshake whose
 * runtime goes out over the test's stub server, so the page past the
 * handshake reads exactly as in production. The page's own cases are
 * in `session-page.test.tsx`.
 */

const { handshakeMock } = vi.hoisted(() => ({
  handshakeMock: vi.fn<() => SmartHandshake>(),
}))
vi.mock('@wildflowerhealthio/fhir-r4-react/smart', async (importOriginal) => {
  const actual = await importOriginal<typeof SmartModule>()
  return {
    ...actual,
    useSmartHandshake: () => handshakeMock(),
    useRedirectToRootOnFailure: (): void => undefined,
  }
})

const { SmartHandshake: SmartHandshakeOf, smartRuntimeFor } =
  await import('@wildflowerhealthio/fhir-r4-react/smart')
const { PendingConnectionContext } = await import('@wildflowerhealthio/smart-app-react')
const { App } = await import('./app.tsx')

beforeEach(() => {
  handshakeMock.mockReset()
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
      <PendingConnectionContext
        value={{
          completing: Effect.never,
          appRootRedirectUri: `${window.location.origin}/`,
          onConnected: () => undefined,
        }}
      >
        <App
          page={{
            openedPage: openedPageWith(),
            chosenLifters: chosenLiftersStarting(['ada']),
            navigate: (): void => undefined,
          }}
          onSaveUnderWayChange={(): void => undefined}
        />
      </PendingConnectionContext>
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
    expect(screen.getByText('Loading…')).toBeDefined()
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
  })

  it("should open the session page on the server the sign-in returned from, reading the chosen lifter's workout", async () => {
    // Arrange
    const liftersOn = liftersServer()
    seedStartedLifter(liftersOn, ADA)
    handshakeMock.mockReturnValue(
      SmartHandshakeOf.Ready({
        runtime: smartRuntimeFor(
          stubConnection({ accessToken: Option.some('lifters-token') }),
          liftersOn.server.transport
        ),
      })
    )

    // Act
    renderApp()

    // Assert
    expect(await screen.findByRole('heading', { level: 1, name: 'WatchLifts' })).toBeDefined()
    expect(
      await screen.findByRole('heading', { name: 'Next workout: day A' }, { timeout: 10_000 })
    ).toBeDefined()
    expect(
      liftersOn.server.requests.every(
        (request) => request.headers['authorization'] === 'Bearer lifters-token'
      )
    ).toBe(true)
  })
})
