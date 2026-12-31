import { createRouter, type RouterHistory } from '@tanstack/react-router'

import { routeTree } from './routeTree.gen.ts'

/** The catalog site's router. */
type CatalogRouter = ReturnType<typeof createRouter<typeof routeTree>>

/**
 * The catalog site's router over `history`, at `basepath`, the directory
 * the build is served from: one build serves its origin's root and a PR
 * preview's `/pr-<n>/`.
 */
const buildRouter = (options: {
  readonly history: RouterHistory
  readonly basepath: string
}): CatalogRouter =>
  createRouter({
    routeTree,
    history: options.history,
    basepath: options.basepath,
    // Back from an app's page returns to the same place in the list.
    scrollRestoration: true,
  })

/** Takes the server's name (`?iss=`) out of the URL `router` is at. */
const forgetServer = (router: CatalogRouter): void => {
  void router.navigate({
    to: '.',
    search: (search) => ({ ...search, iss: undefined }),
    replace: true,
  })
}

// The site's is the only router on the page, so registering it types every
// `<Link to>` and `navigate` against its routes.
declare module '@tanstack/react-router' {
  interface Register {
    router: CatalogRouter
  }
}

export { buildRouter, forgetServer }
