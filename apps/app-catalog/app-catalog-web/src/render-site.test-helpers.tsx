import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { render } from '@testing-library/react'
import { Option } from 'effect'
import { type MockInstance, vi } from 'vite-plus/test'

import { buildRouter, forgetServer } from './router.ts'
import { Boot } from './server-session/boot.ts'
import { ServerConnectionProvider } from './server-session/server-connection-provider.tsx'
import type { SignInProblem } from './server-session/sign-in.ts'
import {
  SERVER_URL,
  stubPage,
  type StubPage,
  stubServer,
  type StubServer,
  type StubServerOptions,
} from './stub-server.test-helpers.ts'

/** How {@link renderSiteAt} renders the site. */
interface RenderSiteOptions extends StubServerOptions {
  /** Whether the page is signed in to the stub server; it isn't by default. */
  readonly signedIn?: boolean
  readonly signInProblem?: SignInProblem
  /** The query client to read with; by default one that retries nothing. */
  readonly queryClient?: QueryClient
}

/** The rendered site, and what it runs over. */
interface RenderedSite {
  readonly fetchSpy: MockInstance<typeof fetch>
  readonly queryClient: QueryClient
  readonly router: ReturnType<typeof buildRouter>
  readonly server: StubServer
  readonly page: StubPage
}

/** Renders the site at `url` under a root basepath, over a stub server and the site's own catalog. */
const renderSiteAt = (
  url: string,
  {
    signedIn = false,
    signInProblem,
    queryClient = new QueryClient(),
    ...serverOptions
  }: RenderSiteOptions = {}
): RenderedSite => {
  const server = stubServer(serverOptions)
  const page = stubPage(url, server)
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(server.fetch)
  const router = buildRouter({
    history: createMemoryHistory({ initialEntries: [url] }),
    basepath: '/',
  })
  render(
    <QueryClientProvider client={queryClient}>
      <ServerConnectionProvider
        boot={
          signedIn
            ? Boot.SignedIn({
                session: {
                  serverUrl: SERVER_URL,
                  authorizationApiUrl: `${SERVER_URL}/authorization/`,
                  accessToken: 'the-token',
                },
              })
            : Boot.SignedOut({ signInProblem: Option.fromNullable(signInProblem) })
        }
        page={page}
        basepath="/"
        forgetServerInUrl={() => {
          forgetServer(router)
        }}
      >
        <RouterProvider router={router} />
      </ServerConnectionProvider>
    </QueryClientProvider>
  )
  return { fetchSpy, queryClient, router, server, page }
}

export { renderSiteAt }
export type { RenderedSite, RenderSiteOptions }
