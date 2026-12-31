import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// The design-system stylesheet stack in its load-bearing order, before the
// page's own CSS modules so they win on tied specificity.
import '@wildflowerhealthio/react-tundraish/styles'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserHistory, RouterProvider } from '@tanstack/react-router'
import { restoreRedirectedUrl } from '@wildflowerhealthio/branding-core'
import { addOsColorSchemeListener } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'

import { buildRouter, forgetServer } from './router.ts'
import { Boot, bootPage, type SettledBoot } from './server-session/boot.ts'
import { ServerConnectionProvider } from './server-session/server-connection-provider.tsx'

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

const basepath = basepathOf(import.meta.url)

/** Renders the catalog for what the page's load found. */
const renderCatalog = (container: HTMLElement, boot: SettledBoot): void => {
  const router = buildRouter({ history: createBrowserHistory(), basepath })
  createRoot(container).render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <ServerConnectionProvider
          boot={boot}
          page={window}
          basepath={basepath}
          forgetServerInUrl={() => {
            forgetServer(router)
          }}
        >
          <RouterProvider router={router} />
        </ServerConnectionProvider>
      </QueryClientProvider>
    </StrictMode>
  )
}

/**
 * Finishes or starts the sign-in this load asks for, then renders the
 * catalog. A page that is leaving to sign in renders only if the reader comes
 * Back to it as it was, from the browser's back-forward cache.
 */
const start = async (container: HTMLElement): Promise<void> => {
  const boot = await bootPage(window, basepath)
  if (boot._tag !== 'Leaving') {
    renderCatalog(container, boot)
    return
  }
  window.addEventListener('pageshow', ({ persisted }) => {
    if (persisted && !container.hasChildNodes()) {
      renderCatalog(container, Boot.SignedOut({ signInProblem: Option.none() }))
    }
  })
}

const container = document.getElementById('root')
if (container !== null) void start(container)
