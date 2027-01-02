import { HttpClient, HttpClientResponse } from '@effect/platform'
import { QueryClient, QueryClientProvider, useMutation } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { AuthorizationServerHttpApiClient } from '@wildflowerhealthio/authorization-core/clients'
import { PatientLimit } from '@wildflowerhealthio/authorization-core/domain'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  Cause,
  DateTime,
  Duration,
  Effect,
  Exit,
  FastCheck as fc,
  Layer,
  Option,
  pipe,
  Runtime,
  TestClock,
  TestContext,
} from 'effect'
import { type JSX, type ReactNode } from 'react'
import { afterEach, describe, expect, test, vi } from 'vite-plus/test'

import { sliceRuntimeLayer } from '../router-context.ts'
import {
  EssentialClientDisableRefusal,
  useUpdateClientMutation,
  useUpdateRefreshPolicyMutation,
} from './clients.ts'
import { ExpiredDeviceConsent, foldExpiredDeviceConsent } from './device-consent.ts'
import {
  ResetNeedsWiderSignIn,
  useResetAccessMutation,
  useRevokeBrowserSessionMutation,
  useRevokeGrantMutation,
} from './index.ts'
import { foldExpiredConsent, oauthConsentMutationOptions } from './oauth-consent.ts'
import { useRunAuthed } from './use-run-authed.ts'

/**
 * Pins each authorization server mutation's `onSuccess` invalidation keys — the
 * whole point of the TanStack migration is that refetches ride
 * `invalidateQueries` rather than the old `refreshKey`, so a wrong key
 * (e.g. invalidating the wrong root, or a dead self-invalidate that a
 * navigated-away screen never re-reads) is a silent regression CI would
 * otherwise pass.
 *
 * The mutations read `runAuthed` from router context via
 * `useRouteContext({ from: '__root__' })`. Rather than mount a whole
 * router, mock `useRouteContext` to feed the stub runner through its
 * `select`, and provide a real `QueryClientProvider` so `useQueryClient`
 * and `useMutation` resolve. The transport is stubbed: `runAuthed`
 * resolves immediately so `onSuccess` fires and we can read the spied
 * `invalidateQueries` calls.
 */

const runAuthedStub = vi.fn(
  (
    _effect: Effect.Effect<
      unknown,
      unknown,
      HttpClient.HttpClient | AuthorizationServerHttpApiClient
    >
  ) => Promise.resolve<unknown>(undefined)
)

vi.mock('@tanstack/react-router', () => ({
  // Mirrors `useRouteContext({ from, select })`: the slice's
  // `useRunAuthed` passes a `select` that pulls `context.runAuthed`.
  useRouteContext: ({
    select,
  }: {
    select: (context: { runAuthed: unknown }) => unknown
  }): unknown => select({ runAuthed: runAuthedStub }),
}))

const renderWithClient = <THook,>(
  useHook: () => THook
): { result: { current: THook }; queryClient: QueryClient } => {
  const queryClient = new QueryClient()
  const wrapper = ({ children }: { readonly children: ReactNode }): JSX.Element => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(useHook, { wrapper })
  return { result, queryClient }
}

afterEach(() => {
  runAuthedStub.mockClear()
})

describe('useRevokeGrantMutation invalidation', () => {
  test('invalidates the grants list root and the revoked grant detail', async () => {
    const { result, queryClient } = renderWithClient(() => useRevokeGrantMutation())
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    await result.current.mutateAsync({ id: 'grant-1', clientId: 'client-a' })

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['authorization', 'grants'] })
    })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['authorization', 'grant', 'grant-1'] })
  })
})

describe('useRevokeGrantMutation request', () => {
  test('deletes the grant, then revokes every token its client holds', async () => {
    // Arrange
    const requests = routeRunAuthedThroughRecordingHttpClient(
      DateTime.unsafeMake(0),
      () => new Response(null, { status: 204 })
    )
    const { result } = renderWithClient(() => useRevokeGrantMutation())

    // Act
    await result.current.mutateAsync({ id: 'grant-1', clientId: 'client-a' })

    // Assert
    expect(requests.map(({ method, url, body }) => ({ method, url, body }))).toEqual([
      { method: 'DELETE', url: '/authorization/grants/grant-1', body: undefined },
      {
        method: 'POST',
        url: '/authorization/revocations',
        body: { subject: 'client-a' },
      },
    ])
  })
})

describe('useRevokeGrantMutation after a half-failed revoke', () => {
  test('a grant already gone still has its client’s tokens revoked', async () => {
    // Arrange — the DELETE answers 404 GrantNotFound: an earlier revoke
    // deleted the grant and then failed to revoke the tokens.
    const requests = routeRunAuthedThroughRecordingHttpClient(DateTime.unsafeMake(0), (method) =>
      method === 'DELETE'
        ? Response.json({ error: 'GrantNotFound', id: 'grant-1' }, { status: 404 })
        : new Response(null, { status: 204 })
    )
    const { result } = renderWithClient(() => useRevokeGrantMutation())

    // Act
    await result.current.mutateAsync({ id: 'grant-1', clientId: 'client-a' })

    // Assert
    expect(requests.map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'DELETE', url: '/authorization/grants/grant-1' },
      { method: 'POST', url: '/authorization/revocations' },
    ])
  })

  test('a failed revocation still refreshes the grants list', async () => {
    // Arrange — the DELETE lands, the revocation fails.
    routeRunAuthedThroughRecordingHttpClient(DateTime.unsafeMake(0), (method) =>
      method === 'DELETE'
        ? new Response(null, { status: 204 })
        : new Response(null, { status: 500 })
    )
    const { result, queryClient } = renderWithClient(() => useRevokeGrantMutation())
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    // Act
    await expect(
      result.current.mutateAsync({ id: 'grant-1', clientId: 'client-a' })
    ).rejects.toBeDefined()

    // Assert
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['authorization', 'grants'] })
    })
  })
})

describe('useRevokeBrowserSessionMutation', () => {
  test('deletes the browser session and refreshes the browsers list', async () => {
    // Arrange
    const requests = routeRunAuthedThroughRecordingHttpClient(
      DateTime.unsafeMake(0),
      () => new Response(null, { status: 204 })
    )
    const { result, queryClient } = renderWithClient(() => useRevokeBrowserSessionMutation())
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    // Act
    await result.current.mutateAsync({ sid: 'session-1' })

    // Assert
    expect(requests.map(({ method, url }) => ({ method, url }))).toEqual([
      { method: 'DELETE', url: '/authorization/browser-sessions/session-1' },
    ])
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['authorization', 'browser-sessions'],
      })
    })
  })

  test('a session already gone counts as revoked, and refreshes the browsers list', async () => {
    // Arrange — the session ended elsewhere since the list was read.
    routeRunAuthedThroughRecordingHttpClient(DateTime.unsafeMake(0), () =>
      Response.json({ error: 'BrowserSessionNotFound', sid: 'session-1' }, { status: 404 })
    )
    const { result, queryClient } = renderWithClient(() => useRevokeBrowserSessionMutation())
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    // Act
    await result.current.mutateAsync({ sid: 'session-1' })

    // Assert
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['authorization', 'browser-sessions'],
      })
    })
  })
})

describe('useResetAccessMutation', () => {
  test.each(['approvals', 'approvals_and_apps'] as const)(
    'posts the %s reset, then invalidates every query',
    async (reset) => {
      // Arrange
      const requests = routeRunAuthedThroughRecordingHttpClient(
        DateTime.unsafeMake(0),
        () => new Response(null, { status: 204 })
      )
      const { result, queryClient } = renderWithClient(() => useResetAccessMutation())
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

      // Act
      await result.current.mutateAsync({ reset })

      // Assert
      expect(requests.map(({ method, url, body }) => ({ method, url, body }))).toEqual([
        { method: 'POST', url: '/authorization/resets', body: { reset } },
      ])
      await waitFor(() => {
        expect(invalidateSpy).toHaveBeenCalledWith()
      })
    }
  )

  test('a token short of the reset’s scopes fails with ResetNeedsWiderSignIn', async () => {
    // Arrange
    routeRunAuthedThroughRecordingHttpClient(DateTime.unsafeMake(0), () =>
      Response.json(
        { error: 'InsufficientScope', missingScopes: ['wildflower/Client.d'] },
        { status: 403 }
      )
    )
    const { result } = renderWithClient(() => useResetAccessMutation())

    // Act
    const reset = result.current.mutateAsync({ reset: 'approvals' })

    // Assert
    await expect(reset).rejects.toThrow(
      new ResetNeedsWiderSignIn({ missingScopes: ['wildflower/Client.d'] }).message
    )
  })

  test('a failed reset invalidates nothing', async () => {
    // Arrange
    routeRunAuthedThroughRecordingHttpClient(
      DateTime.unsafeMake(0),
      () => new Response(null, { status: 500 })
    )
    const { result, queryClient } = renderWithClient(() => useResetAccessMutation())
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    // Act
    await expect(result.current.mutateAsync({ reset: 'approvals' })).rejects.toBeDefined()

    // Assert
    expect(invalidateSpy).not.toHaveBeenCalled()
  })
})

const clientSwitches = ['disable', 'enable'] as const

describe('useUpdateClientMutation invalidation', () => {
  test.each(clientSwitches)('%s invalidates the clients list root', async (action) => {
    const { result, queryClient } = renderWithClient(() => useUpdateClientMutation())
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    await result.current.mutateAsync({ clientId: 'ohif-viewer', action })

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['authorization', 'clients'] })
    })
  })
})

describe('useUpdateClientMutation request', () => {
  test('disable PATCHes the client resource with the Clock time', async () => {
    // Arrange
    const now = DateTime.unsafeMake('2026-09-01T12:00:00.000Z')
    const requests = routeRunAuthedThroughRecordingHttpClient(now)
    const { result } = renderWithClient(() => useUpdateClientMutation())

    // Act
    const updated = await result.current.mutateAsync({ clientId: 'ohif-viewer', action: 'disable' })

    // Assert
    expect(requests.map(({ method, body }) => ({ method, body }))).toEqual([
      { method: 'PATCH', body: { disabledAt: '2026-09-01T12:00:00.000Z' } },
    ])
    expect(requests[0]?.url).toMatch(/\/authorization\/clients\/ohif-viewer$/)
    expect(updated.clientId).toBe(respondedClient.clientId)
  })

  test('enable PATCHes the client resource with a null disabledAt', async () => {
    // Arrange
    const requests = routeRunAuthedThroughRecordingHttpClient(DateTime.unsafeMake(0))
    const { result } = renderWithClient(() => useUpdateClientMutation())

    // Act
    await result.current.mutateAsync({ clientId: 'ohif-viewer', action: 'enable' })

    // Assert
    expect(requests.map(({ method, body }) => ({ method, body }))).toEqual([
      { method: 'PATCH', body: { disabledAt: null } },
    ])
  })

  test('should always send the Clock time when disabling', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.date({ noInvalidDate: true }).map((date) => DateTime.unsafeMake(date)),
        async (now) => {
          // Arrange
          const requests = routeRunAuthedThroughRecordingHttpClient(now)
          const { result } = renderWithClient(() => useUpdateClientMutation())

          // Act
          await result.current.mutateAsync({ clientId: 'ohif-viewer', action: 'disable' })

          // Assert
          expect(requests.map(({ body }) => body)).toEqual([
            { disabledAt: DateTime.formatIso(now) },
          ])
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  test('keeps a URL-shaped client id in a single path segment', async () => {
    // Arrange — trust on first use admits any `client_id`, including URLs.
    const clientId = 'https://app.example.com/client'
    const requests = routeRunAuthedThroughRecordingHttpClient(DateTime.unsafeMake(0))
    const { result } = renderWithClient(() => useUpdateClientMutation())

    // Act
    await result.current.mutateAsync({ clientId, action: 'enable' })

    // Assert
    expect(requests.map(({ url }) => url)).toEqual([
      expect.stringMatching(new RegExp(`/clients/${escapeRegExp(encodeURIComponent(clientId))}$`)),
    ])
  })

  test('should always round-trip any client id through its path segment', async () => {
    await fc.assert(
      fc.asyncProperty(
        // `webUrl` biases toward `/`, `?`, `#` and `%` — plain strings rarely hit them.
        fc.oneof(
          fc.string({ unit: 'binary' }),
          fc.webUrl({ withQueryParameters: true, withFragments: true })
        ),
        fc.constantFrom(...clientSwitches),
        async (clientId, action) => {
          // Arrange
          const requests = routeRunAuthedThroughRecordingHttpClient(DateTime.unsafeMake(0))
          const { result } = renderWithClient(() => useUpdateClientMutation())

          // Act
          await result.current.mutateAsync({ clientId, action })

          // Assert
          const segment = /\/clients\/([^/?#]*)$/.exec(requests[0]?.url ?? '')
          expect(segment).not.toBeNull()
          expect(decodeURIComponent(segment?.[1] ?? '')).toBe(clientId)
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('useUpdateRefreshPolicyMutation', () => {
  test('PATCHes the whole policy in seconds and invalidates the clients list root', async () => {
    // Arrange
    const requests = routeRunAuthedThroughRecordingHttpClient(DateTime.unsafeMake(0))
    const { result, queryClient } = renderWithClient(() => useUpdateRefreshPolicyMutation())
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    // Act
    await result.current.mutateAsync({
      clientId: 'ohif-viewer',
      refreshPolicy: {
        idleTtl: Option.some(Duration.minutes(30)),
        maxTtl: Option.none(),
        endsWithBrowserSession: true,
      },
    })

    // Assert
    expect(requests.map(({ method, body }) => ({ method, body }))).toEqual([
      {
        method: 'PATCH',
        body: {
          refreshPolicy: {
            idleTtlSeconds: 1800,
            maxTtlSeconds: null,
            endsWithBrowserSession: true,
          },
        },
      },
    ])
    expect(requests[0]?.url).toMatch(/\/authorization\/clients\/ohif-viewer$/)
    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['authorization', 'clients'] })
    })
  })
})

describe('useUpdateClientMutation of an essential client', () => {
  test('a 409 EssentialClient fails with the essential-client message', async () => {
    // Arrange — the server refuses the disable.
    routeRunAuthedThroughRecordingHttpClient(DateTime.unsafeMake(0), () =>
      Response.json({ error: 'EssentialClient', clientId: 'host-app' }, { status: 409 })
    )
    const { result } = renderWithClient(() => useUpdateClientMutation())

    // Act
    const failure: unknown = await result.current
      .mutateAsync({ clientId: 'host-app', action: 'disable' })
      .then(
        () => undefined,
        (error: unknown) => error
      )

    // Assert — the decoded refusal, as the message the error banner shows.
    const cause = Runtime.isFiberFailure(failure)
      ? failure[Runtime.FiberFailureCauseId]
      : Cause.empty
    expect(Cause.failureOption(cause)).toEqual(
      Option.some(new EssentialClientDisableRefusal({ clientId: 'host-app' }))
    )
    expect(failure instanceof Error ? failure.message : failure).toBe(
      'This client is essential. Disabling it would leave you no way into your server.'
    )
  })
})

describe('foldExpiredConsent', () => {
  test('folds an OAuthConsentNotFound failure into the error result with retry copy', async () => {
    // Arrange — the failure shape the server returns once the consent's
    // 5-minute TTL has passed (expired reads as not-found).
    const notFound = Effect.fail({ error: 'OAuthConsentNotFound', id: 'consent-9' })

    // Act
    const decision = await Effect.runPromise(foldExpiredConsent(notFound))

    // Assert — the 404 becomes the result's error arm, with try-again copy.
    expect(decision).toEqual({
      status: 'error',
      message:
        'This authorization request has expired or was already completed. Return to the app and try connecting again.',
    })
  })

  test('passes an unrelated failure through untouched', async () => {
    const transportFailure = Effect.fail(new Error('socket hang up'))

    await expect(Effect.runPromise(foldExpiredConsent(transportFailure))).rejects.toThrow(
      'socket hang up'
    )
  })
})

describe('foldExpiredDeviceConsent', () => {
  test('folds a DeviceConsentNotFound failure into ExpiredDeviceConsent with the way out', async () => {
    // Arrange — the failure shape the server returns once the device request's
    // TTL has passed, or it was decided elsewhere (both read as not-found).
    const notFound = Effect.fail({ error: 'DeviceConsentNotFound', userCode: 'WDJB-MJHT' })

    // Act
    const exit = await Effect.runPromiseExit(foldExpiredDeviceConsent(notFound))

    // Assert
    expect(exit).toEqual(Exit.fail(new ExpiredDeviceConsent({ userCode: 'WDJB-MJHT' })))
    expect(new ExpiredDeviceConsent({ userCode: 'WDJB-MJHT' }).message).toBe(
      'This device request has expired or was already decided. Start pairing again on the device to get a new code.'
    )
  })

  test('passes an unrelated failure through untouched', async () => {
    const transportFailure = Effect.fail(new Error('socket hang up'))

    await expect(Effect.runPromise(foldExpiredDeviceConsent(transportFailure))).rejects.toThrow(
      'socket hang up'
    )
  })
})

describe('oauthConsentMutationOptions approve', () => {
  test('decodes a 403 naming the scopes the approver lacks', async () => {
    // Arrange — the approver's token covers `.u` but not every ticked scope.
    const refusal = { error: 'InsufficientScope', missingScopes: ['patient/Condition.rs'] }
    routeRunAuthedThroughRecordingHttpClient(DateTime.unsafeMake(0), () =>
      Response.json(refusal, { status: 403 })
    )
    const { result } = renderWithClient(() =>
      useMutation(oauthConsentMutationOptions(useRunAuthed()))
    )

    // Act
    const approval = result.current.mutateAsync({
      kind: 'approve',
      id: 'consent-1',
      payload: {
        approvedScopes: ['patient/Observation.rs', 'patient/Condition.rs'],
        patient: null,
        patientLimit: PatientLimit.nobody,
        acknowledgedRegistrationChange: false,
        acknowledgedPatientAccessWidening: false,
      },
    })

    // Assert — the typed body the step-up surface reads (under the runner's
    // `FiberFailure`), not an opaque failure.
    const failure: unknown = await approval.then(
      () => undefined,
      (error: unknown) => error
    )
    expect(Runtime.isFiberFailure(failure)).toBe(true)
    const cause = Runtime.isFiberFailure(failure)
      ? failure[Runtime.FiberFailureCauseId]
      : Cause.empty
    expect(Cause.failureOption(cause)).toEqual(Option.some(refusal))
  })
})

// Helpers

/** The client the recording stub answers `UpdateClient` with, as JSON. */
const respondedClient = {
  clientId: 'ohif-viewer',
  name: 'OHIF Viewer',
  kind: 'public',
  redirectUris: ['/'],
  allowedScopes: ['openid'],
  allowedGrantTypes: ['authorization_code'],
  registeredAt: '2026-01-15T09:30:00.000Z',
  disabledAt: null,
  softwareId: null,
  essential: false,
  kept: null,
  refreshPolicy: { idleTtlSeconds: 604800, maxTtlSeconds: 2592000, endsWithBrowserSession: false },
}

/** One request as the recording stub saw it; `body` is the parsed JSON, if any. */
interface RecordedRequest {
  readonly method: string
  readonly url: string
  readonly body: unknown
}

/**
 * Makes the next `runAuthed` call run its effect for real over a stub
 * `HttpClient` that answers with `respond()` (by default `200` with
 * {@link respondedClient}) and records each request — so a test can read the
 * method, path and body `HttpApiClient` actually built, or how it decoded the
 * answer. The effect's `Clock` is a `TestClock` set to `now`.
 */
const routeRunAuthedThroughRecordingHttpClient = (
  now: DateTime.Utc,
  respond: (method: string) => Response = () => Response.json(respondedClient, { status: 200 })
): readonly RecordedRequest[] => {
  const requests: RecordedRequest[] = []
  const recordingHttpClient = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      requests.push({
        method: request.method,
        url: request.url,
        body:
          request.body._tag === 'Uint8Array'
            ? JSON.parse(new TextDecoder().decode(request.body.body))
            : undefined,
      })
      return Effect.succeed(HttpClientResponse.fromWeb(request, respond(request.method)))
    })
  )
  runAuthedStub.mockImplementationOnce((effect) =>
    Effect.runPromise(
      TestClock.setTime(DateTime.toEpochMillis(now)).pipe(
        Effect.zipRight(effect),
        Effect.provide(pipe(sliceRuntimeLayer, Layer.provideMerge(recordingHttpClient))),
        Effect.provide(TestContext.TestContext),
        Effect.scoped
      )
    )
  )
  return requests
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
