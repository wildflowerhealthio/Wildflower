import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// The design-system stylesheet stack in its load-bearing order, before the
// page's own CSS modules so they win on tied specificity.
import '@wildflowerhealthio/react-tundraish/styles'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserHistory, RouterProvider } from '@tanstack/react-router'
import { restoreRedirectedUrl } from '@wildflowerhealthio/branding-core'
import { addOsColorSchemeListener } from '@wildflowerhealthio/react-tundraish'

import { buildRouter } from './router.ts'

// Complete a GitHub Pages 404 redirect before anything reads the URL — see
// "The 404 redirect" in `slices/branding/AGENTS.md`.
restoreRedirectedUrl(window)

addOsColorSchemeListener()

/**
 * The directory the build is served from, read off this module's URL, which
 * sits one directory below it (`assets/` in a build, `src/` under the dev
 * server), as `smart-app-react`'s `basepathOf` reads it. The page's own
 * URL cannot say: a 404 redirect lands it on a deep route. A function of the
 * URL rather than `new URL('..', import.meta.url)` inline, which Vite would
 * rewrite as an asset reference.
 */
const basepathOf = (moduleUrl: string): string => new URL('..', moduleUrl).pathname

const router = buildRouter({
  history: createBrowserHistory(),
  basepath: basepathOf(import.meta.url),
})
const queryClient = new QueryClient()

const container = document.getElementById('root')
if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>
  )
}
