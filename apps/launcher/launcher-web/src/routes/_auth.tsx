import { createFileRoute, Outlet } from '@tanstack/react-router'
import { homeScreenQueryOptions } from '@wildflowerhealthio/apps-react'
import { sectionUrl } from '@wildflowerhealthio/branding-core'
import { preconnect } from 'react-dom'

import type { RouterContext } from '../router-context.ts'
import { wildflowerRouteOptions } from '../session/auth-gated-route-options.ts'

/**
 * Pathless `_auth` layout. Gates owner-facing routes on a live bearer
 * token via a `beforeLoad` that `await`s the injected
 * `context.awaitAuthReady()` — with no token it bubbles a TanStack
 * `redirect` to the landing page. Every route under it calls
 * Wildflower-only endpoints, so the same `beforeLoad` then redirects a
 * session on a plain SMART server to its own Home, `/fhir-home`
 * (`wildflowerRouteOptions`). Once the gate passes the matched child route
 * renders through `<Outlet>`, with its authed loaders guaranteed a token and
 * a Wildflower server.
 *
 * The route's `loader` runs once per gate-pass and warms the key startup
 * query (the home screen) so the main destination renders without a network
 * spinner. It is best-effort: `Promise.allSettled` keeps a prefetch failure
 * from failing the route, whose own loaders report it. It also connects to
 * the App Catalog's host, which serves the icons of Wildflower's apps, so the
 * tiles' icons don't wait on a connection once the tiles are drawn.
 */
const authLoader = async ({ context }: { readonly context: RouterContext }): Promise<void> => {
  preconnect(sectionUrl('appCatalog'))
  await Promise.allSettled([
    context.queryClient.query({
      ...homeScreenQueryOptions(context.runAuthed),
      staleTime: 'static',
    }),
  ])
}

const Route = createFileRoute('/_auth')({
  ...wildflowerRouteOptions,
  loader: authLoader,
  component: Outlet,
})

// `authLoader` is exported for its unit test.
export { authLoader, Route }
