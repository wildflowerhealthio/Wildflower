import { createMemoryHistory, createRootRoute, createRoute } from '@tanstack/react-router'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import type * as AuthorizationReact from '@wildflowerhealthio/authorization-react'
import { type AuthState, Unauthed } from '@wildflowerhealthio/react-kitchen-sink'
import { Effect, Layer, SubscriptionRef } from 'effect'
import { useEffect, type JSX, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test'

/**
 * Regression guard for the provider tier that lives above the router.
 * `<RootShell>` renders the brand bar and an `<Outlet />`: no slice client providers
 * nest there. The stack lives above `<RouterProvider>`: `AuthStateProvider`
 * among it.
 *
 * The invariant: TanStack's `<RouterProvider>` does NOT remount what sits
 * above it on child navigations — children mount/unmount inside the
 * `<Outlet />` — so the provider tier keeps state across nav.
 *
 * Strategy: mock each provider as an identity passthrough that records
 * `'mount'` / `'unmount'` events into a shared `lifecycleSpy`, so the test
 * exercises only mount semantics — not Effect runtimes. The event log distinguishes "the provider
 * stayed put" (log unchanged by nav) from "rebuilt under the new
 * route" (mount + unmount appended).
 */

// `vi.hoisted` lifts these declarations above the `vi.mock` factory
// invocations (Vitest hoists `vi.mock` to the top of the file, so any
// non-hoisted reference inside a factory would be a temporal-dead-zone
// crash at module load).
const { lifecycleSpy, makePassthrough } = vi.hoisted(() => {
  const spy = vi.fn<(event: 'mount' | 'unmount', providerName: string) => void>()
  const factory = (name: string): ((props: { readonly children?: ReactNode }) => JSX.Element) => {
    const Passthrough = ({ children }: { readonly children?: ReactNode }): JSX.Element => {
      // `useEffect(..., [])` mount + cleanup pair — records mount on
      // first commit and unmount on cleanup. Recording both halves
      // catches the regression mode where a layout-route promotion
      // tears down the stack on navigation (an unmount event without a
      // corresponding remount would still appear here even if the new
      // route doesn't re-render the providers).
      useEffect(() => {
        spy('mount', name)
        return () => {
          spy('unmount', name)
        }
      }, [])
      return <>{children}</>
    }
    Passthrough.displayName = `MockPassthrough(${name})`
    return Passthrough
  }
  return { lifecycleSpy: spy, makePassthrough: factory }
})

// Mock every slice provider package as a passthrough. Mocks only need to
// satisfy the surface the modules under test import.
vi.mock('@wildflowerhealthio/react-kitchen-sink', () => ({
  AuthStateProvider: makePassthrough('AuthStateProvider'),
  // The test seeds the store with `Unauthed()`; the mock only needs a value the
  // `SubscriptionRef` can hold (nothing asserts on it).
  Unauthed: () => ({ _tag: 'Unauthed' }),
  // Mirror the real `cn` helper so the ErrorBoundary in `buildAppTree`'s
  // tree (`react-tundraish` reads `cn` via this re-export) doesn't
  // crash if the rendered subtree throws.
  cn: (
    ...args: ReadonlyArray<string | undefined | null | false | Record<string, boolean>>
  ): string => args.filter((a): a is string => typeof a === 'string').join(' '),
}))
// The `RootShell` lifecycle test only consumes the slice runtime
// layer and the logout row; the `AuthStateStore` itself is constructed
// inline in the test body below.
vi.mock('@wildflowerhealthio/authorization-react', async (importOriginal) => {
  const actual = await importOriginal<typeof AuthorizationReact>()
  return {
    AuthorizationRouterContext: { sliceRuntimeLayer: Layer.empty },
    authorizationLogoutSettingsItem: actual.authorizationLogoutSettingsItem,
  }
})
// fhir-r4-react no longer ships a client provider — the app composes its
// `sliceRuntimeLayer` into the runtime layer (see `router-context.ts`),
// so the mock now mirrors the other migrated slices' router-context shape.
vi.mock('@wildflowerhealthio/fhir-r4-react', () => ({
  FhirR4ResourcesRouterContext: { sliceRuntimeLayer: Layer.empty },
}))
// The brand bar's telemetry control reads the consent gate, which this harness
// doesn't mount.
vi.mock('@wildflowerhealthio/telemetry-react', () => ({ ConsentStatusControl: () => null }))
vi.mock('@wildflowerhealthio/apps-react', () => ({
  AppsRouterContext: { sliceRuntimeLayer: Layer.empty },
}))
// `buildAppTree` wraps the tree in `telemetry-web`'s `<ErrorBoundary>` and
// reports to `Sentry`. Neither is the thing under test, and the real
// `ErrorBoundary` would mask assertion failures by swallowing them into
// Sentry — so reduce the boundary to a passthrough and `Sentry` to a
// no-op.
vi.mock('@wildflowerhealthio/telemetry-web', () => ({
  ErrorBoundary: ({ children }: { readonly children?: ReactNode }): JSX.Element => <>{children}</>,
  Sentry: { captureException: () => {} },
}))
// `buildAppTree` imports the real `routeTree.gen.ts`, whose top-level
// imports eagerly pull in every slice's route screens (Effect HttpApi
// clients, CSS modules, sync runners). Those modules are incidental to
// the provider wiring the "buildAppTree provider lifecycle" block
// pins, and would drag network/Effect machinery into the harness — so
// swap the generated tree for a minimal one built from the real
// `__root` route (`RootShell`, already mocked down to passthroughs)
// plus two leaf routes. The router still mounts through the real
// `buildAppTree`, which is the thing being pinned.
//
// `@tanstack/react-router` is not mocked, so the `createRootRoute` /
// `createRoute` imported at the top of this file are the real builders.
// The factory runs lazily — only when `routeTree.gen.ts` is first
// imported (inside the test's `await import('../app-root.tsx')`),
// long after this module finished evaluating — so it can close over the
// `RootShell` import and the `LeafA` / `LeafB` consts declared below.
vi.mock('../routeTree.gen.ts', () => {
  const rootRoute = createRootRoute({ component: RootShell })
  const routeA = createRoute({ getParentRoute: () => rootRoute, path: '/a', component: LeafA })
  const routeB = createRoute({ getParentRoute: () => rootRoute, path: '/b', component: LeafB })
  return { routeTree: rootRoute.addChildren([routeA, routeB]) }
})

// Imported AFTER the vi.mock calls so the mocks intercept the
// transitive imports of `RootShell` and `buildAppTree`. (Vitest hoists
// `vi.mock` above this line at compile time, so the static `import`
// order here is just for human readers.)
import { RootShell } from './root-shell.tsx'
import { ServerKind } from './server-kind.ts'

const LeafA = (): JSX.Element => <div data-testid="leaf-a">A</div>
const LeafB = (): JSX.Element => <div data-testid="leaf-b">B</div>

const lifecycleEventsFor = (name: string): readonly ('mount' | 'unmount')[] =>
  lifecycleSpy.mock.calls
    .filter(([, providerName]) => providerName === name)
    .map(([event]) => event)

describe('buildAppTree provider lifecycle', () => {
  // The providers that live around the router above its matched routes.
  const PROVIDERS_ABOVE_ROUTER = ['AuthStateProvider'] as const

  // `mountAtRoot` mounts into `document.getElementById('root')` via
  // `createRoot`, so the container must exist before each render and be
  // torn down (with its React root) afterwards — otherwise a second
  // `createRoot` on the same node warns and the prior tree's elements
  // linger in the shared jsdom body.
  beforeEach(() => {
    lifecycleSpy.mockClear()
    const container = document.createElement('div')
    container.id = 'root'
    document.body.appendChild(container)
  })

  afterEach(() => {
    cleanup()
    document.getElementById('root')?.remove()
    vi.restoreAllMocks()
  })

  test('the auth/runtime stack mounts once and survives navigation', async () => {
    const { buildAppTree, mountAtRoot } = await import('../app-root.tsx')
    const history = createMemoryHistory({ initialEntries: ['/a'] })

    // Minimal in-memory bearer store — this test is about provider lifetimes
    // across navigation, not the session itself.
    const tokenRef = Effect.runSync(SubscriptionRef.make<AuthState>(Unauthed()))
    const tokenStore = {
      subscribable: tokenRef,
      setAuthState: (s: AuthState): void => Effect.runSync(SubscriptionRef.set(tokenRef, s)),
      serverUrl: (): string | undefined => undefined,
      bearer: (): string | undefined => undefined,
      writeSession: (): void => {},
    }
    await act(async () => {
      mountAtRoot(
        await buildAppTree({
          history,
          tokenStore,
          awaitAuthReady: () => Promise.resolve(),
          effectTelemetryLayer: Layer.empty,
          serverKind: ServerKind.Wildflower(),
        })
      )
    })

    await waitFor(() => {
      expect(screen.getByTestId('leaf-a')).toBeDefined()
    })

    // `mountAtRoot` wraps in `<StrictMode>`, which double-invokes mount
    // effects on the initial commit — so each provider's initial log is
    // `['mount', 'unmount', 'mount']`, not `['mount']`. The invariant
    // under test is NOT "exactly one mount" (that's StrictMode's call)
    // but "navigation leaves the log untouched": capture the settled
    // snapshot, navigate, and assert the log is byte-for-byte identical
    // after. Pinning stability across nav isolates the regression
    // cleanly without coupling to StrictMode's mount-count semantics.
    const beforeNav = Object.fromEntries(
      PROVIDERS_ABOVE_ROUTER.map((name) => [name, lifecycleEventsFor(name)])
    )
    // Every relocated provider must be present (mounted at least once)
    // before navigation — guards against the snapshot silently being
    // empty if a provider were dropped from the `InnerWrap`.
    for (const name of PROVIDERS_ABOVE_ROUTER) {
      expect(beforeNav[name]).toContain('mount')
    }

    // `history.push` is synchronous; the router subscribes to the
    // history and re-renders its `<Outlet />`. Wrapping in `act` flushes
    // the resulting state update so the assertions see the settled tree.
    await act(async () => {
      history.push('/b')
    })

    await waitFor(() => {
      expect(screen.getByTestId('leaf-b')).toBeDefined()
    })
    // Leaf A is gone — confirms the Outlet actually swapped children,
    // so the navigation was real (not a no-op masking the assertion).
    expect(screen.queryByTestId('leaf-a')).toBeNull()

    // The relocated stack is left untouched by navigation: no provider's
    // log gained a trailing unmount/remount. A layout-route regression
    // that pushed any of these below the router's stable boundary would
    // append `'unmount', 'mount'` here.
    for (const name of PROVIDERS_ABOVE_ROUTER) {
      expect(lifecycleEventsFor(name)).toEqual(beforeNav[name])
    }
  })
})
