import { createRouter } from '@tanstack/react-router'
import type { SmartRouterContext } from '@wildflowerhealthio/fhir-r4-react/smart'
import type { SmartAppPage } from '@wildflowerhealthio/smart-app-react'

import { routeTree } from './routeTree.gen.ts'

/** The app's router. */
type DerivationRouter = ReturnType<typeof createRouter<typeof routeTree>>

/**
 * The app's router over `page` (its history, under its basepath: one build
 * serves its origin's root and a PR preview's `/pr-<n>/`), giving every
 * route `context`. A path no route names goes to the root's no-page card
 * wherever it sits (`notFoundMode: 'root'`).
 */
const buildRouter = (
  { history, basepath }: SmartAppPage,
  context: SmartRouterContext
): DerivationRouter =>
  createRouter({
    routeTree,
    history,
    basepath,
    context,
    notFoundMode: 'root',
  })

// The app's is the only router on the page, so registering it types every
// `<Link to>` and `navigate` against its routes.
declare module '@tanstack/react-router' {
  interface Register {
    router: DerivationRouter
  }
}

export { buildRouter }
