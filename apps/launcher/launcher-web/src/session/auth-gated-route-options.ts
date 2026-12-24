import { redirect } from '@tanstack/react-router'

import type { RouterContext } from '../router-context.ts'
import { AuthGatedErrorComponent } from './auth-gated-error.tsx'
import { type HomePath, homePathFor } from './home-path.ts'

/**
 * Shared `beforeLoad` + `errorComponent` pair for top-level routes that
 * need the bearer-token gate and serve only the servers whose Home is one
 * {@link HomePath}. Routes spread
 * one of the two below into their `createFileRoute(...)` options so the gate
 * and its matching retry-screen `errorComponent` stay paired — adding a
 * future auth-gated sibling can't silently drop the `errorComponent` half.
 *
 * Past the gate, a route for the other servers redirects to the session's own
 * Home (`homePathFor`): the Wildflower routes call endpoints no other server
 * has, and the other Home says the server is not a Wildflower one. The redirect
 * is in `beforeLoad`, so the route's loader never runs for the other servers.
 *
 * `errorComponent` is `AuthGatedErrorComponent`, a retry screen in the
 * shared `.page` shell. It lives in a separate `.tsx` file so this options
 * module stays JSX-free and the React Fast-Refresh `only-export-components`
 * rule has no qualm.
 */
const authGatedRouteOptionsFor = (servedHome: HomePath) =>
  ({
    beforeLoad: async ({
      context,
      location,
    }: {
      readonly context: RouterContext
      readonly location: { readonly href: string }
    }): Promise<void> => {
      await context.awaitAuthReady(location.href)
      const home = homePathFor(context.serverKind)
      if (home !== servedHome) throw redirect({ to: home })
    },
    errorComponent: AuthGatedErrorComponent,
  }) as const

/** The gate for the routes only a Wildflower server serves: `_auth` and `/settings`. */
const wildflowerRouteOptions = authGatedRouteOptionsFor('/home')

/** The gate for `/fhir-home`, the Home of every other server. */
const fhirHomeRouteOptions = authGatedRouteOptionsFor('/fhir-home')

export { fhirHomeRouteOptions, wildflowerRouteOptions }
