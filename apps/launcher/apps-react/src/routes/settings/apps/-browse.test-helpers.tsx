/**
 * A server for the Browse apps tests: the page's authed requests go to
 * {@link SERVER_ORIGIN} over the global `fetch` the test stubs, as the
 * launcher's transport sends them to the session's server, and the catalog's
 * go to its own origin.
 */

import { FetchHttpClient, HttpClient, HttpClientRequest } from '@effect/platform'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import { Effect, Layer } from 'effect'
import type { ReactNode } from 'react'
import { vi } from 'vite-plus/test'

import { type RunAuthed, sliceRuntimeLayer } from '../../../router-context.ts'

/** Where the page's authed requests go. */
const SERVER_ORIGIN = 'https://server.example'

/** Every authed request goes to {@link SERVER_ORIGIN}, over the global `fetch`. */
const serverTransport: Layer.Layer<HttpClient.HttpClient> = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(HttpClient.HttpClient, (client) =>
    client.pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl(SERVER_ORIGIN)))
  )
).pipe(Layer.provide(FetchHttpClient.layer))

/** The route context's `runAuthed`, over {@link serverTransport}. */
const testRunAuthed: RunAuthed = (effect) =>
  Effect.runPromise(Effect.provide(effect, sliceRuntimeLayer.pipe(Layer.provide(serverTransport))))

/** The URL `fetch` was asked for, however it was given. */
const requestedUrlOf = (input: RequestInfo | URL): URL =>
  new URL(input instanceof Request ? input.url : input)

/** A request the server was sent: its method, path and JSON body, if any. */
interface ServerRequest {
  readonly method: string
  readonly path: string
  readonly body: unknown
}

/** How the stubbed server answers one request: at once, or when the promise settles. */
type ServerAnswer = (request: ServerRequest) => Response | Promise<Response>

/**
 * Stubs the global `fetch`: the catalog answers `catalogApps`; the server
 * answers each request with `answerServer`. Gives every request the server
 * was sent, in order.
 */
const stubCatalogAndServer = (
  catalogApps: AppCatalog.Catalog,
  answerServer: ServerAnswer
): ServerRequest[] => {
  const serverRequests: ServerRequest[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((input, init) => {
      const url = requestedUrlOf(input)
      if (url.href === AppCatalog.CATALOG_URL) return Promise.resolve(Response.json(catalogApps))
      if (url.origin !== SERVER_ORIGIN) return Promise.reject(new TypeError('Failed to fetch'))
      const sentBody = init?.body
      const request: ServerRequest = {
        method: init?.method ?? 'GET',
        path: url.pathname,
        body:
          // `ArrayBuffer.isView`, not `instanceof Uint8Array`: the body comes
          // from Node's realm, and jsdom's `Uint8Array` is another.
          ArrayBuffer.isView(sentBody) ? JSON.parse(new TextDecoder().decode(sentBody)) : undefined,
      }
      serverRequests.push(request)
      return Promise.resolve(answerServer(request))
    })
  )
  return serverRequests
}

/** A server that holds no client: every read is a `404`. */
const holdingNoClient: ServerAnswer = ({ path }) =>
  Response.json({ error: 'ClientNotFound', clientId: path.split('/').at(-1) }, { status: 404 })

/** Renders `ui` in a fresh query client that retries nothing. */
const renderWithQueryClient = (ui: ReactNode): void => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
}

export {
  holdingNoClient,
  renderWithQueryClient,
  requestedUrlOf,
  stubCatalogAndServer,
  testRunAuthed,
}
export type { ServerAnswer, ServerRequest }
