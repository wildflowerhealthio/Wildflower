/**
 * A server for the pages' tests: their authed requests go to
 * {@link SERVER_ORIGIN} over the global `fetch` the test stubs, as the
 * launcher's transport sends them to the session's server, and the catalog's
 * go to its own origin. {@link homeScreenStore} keeps a home screen as the
 * server's `Basic` endpoints do.
 */

import { FetchHttpClient, HttpClient, HttpClientRequest } from '@effect/platform'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { AppCatalog } from '@wildflowerhealthio/app-catalog-core-js'
import {
  HomeScreen,
  homeScreenResourceOf,
  SignedInFhirBase,
  storedHomeScreenOf,
} from '@wildflowerhealthio/apps-core-js'
import { Effect, Either, Layer, Option, Schema } from 'effect'
import type { ReactNode } from 'react'
import { vi } from 'vite-plus/test'

import { type RunAuthed, sliceRuntimeLayer } from './router-context.ts'

/** Where the page's authed requests go, and the FHIR base it is signed in to. */
const SERVER_ORIGIN = 'https://server.example'

/** Every authed request goes to {@link SERVER_ORIGIN}, over the global `fetch`. */
const serverTransport: Layer.Layer<HttpClient.HttpClient> = Layer.effect(
  HttpClient.HttpClient,
  Effect.map(HttpClient.HttpClient, (client) =>
    client.pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl(SERVER_ORIGIN)))
  )
).pipe(Layer.provide(FetchHttpClient.layer))

/** The route context's `runAuthed`, over {@link serverTransport}, signed in to {@link SERVER_ORIGIN}. */
const testRunAuthed: RunAuthed = (effect) =>
  Effect.runPromise(
    Effect.provide(
      effect,
      Layer.merge(
        sliceRuntimeLayer.pipe(Layer.provide(serverTransport)),
        SignedInFhirBase.layerOf(() => SERVER_ORIGIN)
      )
    )
  )

/** The URL `fetch` was asked for, however it was given. */
const requestedUrlOf = (input: RequestInfo | URL): URL =>
  new URL(input instanceof Request ? input.url : input)

/** A request the server was sent: its method, path, query, headers and JSON body, if any. */
interface ServerRequest {
  readonly method: string
  readonly path: string
  readonly search: URLSearchParams
  readonly headers: Headers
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
        search: url.searchParams,
        headers: new Headers(init?.headers),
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

/** The resource that keeps `homeScreen`, stored as `home` at `versionId`. */
const storedHomeScreenResource = (
  homeScreen: HomeScreen.Type,
  versionId: number
): Record<string, unknown> => ({
  ...homeScreenResourceOf(SERVER_ORIGIN, homeScreen),
  id: 'home',
  meta: { versionId: String(versionId) },
})

/** `body` as the server answers FHIR JSON. */
const json = (body: object, status = 200): Response =>
  Response.json(body, { status, headers: { 'content-type': 'application/fhir+json' } })

const decodeResourceJson = Schema.decodeUnknownSync(
  Schema.Record({ key: Schema.String, value: Schema.Unknown })
)

/** A server's `Basic` endpoints over one home-screen resource, and what it holds. */
interface HomeScreenStore {
  /** Answers a request to `/Basic`, or `None` for any other. */
  readonly answer: (request: ServerRequest) => Option.Option<Response>
  /** The home screen stored, as the launcher reads it; `None` before any write. */
  readonly storedHomeScreen: () => Option.Option<HomeScreen.Type>
  /** Stores `homeScreen` as a later version, as another tab's write would. */
  readonly changeElsewhere: (homeScreen: HomeScreen.Type) => void
}

/**
 * A home screen kept as the server keeps it: none, or `initial` (a home
 * screen, or a resource as stored) at version 1. A search finds it; a create
 * with `If-None-Exist` makes it once, and answers it after (`200`); an update
 * whose `If-Match` names an older version is `412`.
 */
const homeScreenStore = (
  initial: Option.Option<HomeScreen.Type | Record<string, unknown>>
): HomeScreenStore => {
  let version = 1
  let stored: Option.Option<Record<string, unknown>> = Option.map(initial, (homeScreenOrResource) =>
    'entries' in homeScreenOrResource && globalThis.Array.isArray(homeScreenOrResource.entries)
      ? storedHomeScreenResource(HomeScreen.make(homeScreenOrResource.entries), version)
      : homeScreenOrResource
  )
  return {
    answer: ({ method, path, headers, body }) => {
      if (!path.startsWith('/Basic')) return Option.none()
      if (method === 'GET') {
        return Option.some(
          json({
            resourceType: 'Bundle',
            type: 'searchset',
            entry: Option.toArray(stored).map((resource) => ({
              resource,
              search: { mode: 'match' },
            })),
          })
        )
      }
      if (method === 'POST') {
        return Option.some(
          Option.match(stored, {
            onSome: (existing) => json(existing),
            onNone: () => {
              const created = { ...decodeResourceJson(body), id: 'home', meta: { versionId: '1' } }
              stored = Option.some(created)
              return json(created, 201)
            },
          })
        )
      }
      if (headers.get('if-match') !== `W/"${version}"`) {
        return Option.some(json({ resourceType: 'OperationOutcome', issue: [] }, 412))
      }
      version += 1
      const updated = { ...decodeResourceJson(body), meta: { versionId: String(version) } }
      stored = Option.some(updated)
      return Option.some(json(updated))
    },
    storedHomeScreen: () =>
      Option.flatMap(stored, (resource) =>
        Either.getRight(storedHomeScreenOf(resource)).pipe(
          Option.flatMap(({ homeScreen }) => Either.getRight(homeScreen))
        )
      ),
    changeElsewhere: (homeScreen) => {
      version += 1
      stored = Option.some(storedHomeScreenResource(homeScreen, version))
    },
  }
}

/** Renders `ui` in a fresh query client that retries nothing, and gives the client. */
const renderWithQueryClient = (ui: ReactNode): QueryClient => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
  return queryClient
}

export {
  holdingNoClient,
  homeScreenStore,
  renderWithQueryClient,
  requestedUrlOf,
  SERVER_ORIGIN,
  storedHomeScreenResource,
  stubCatalogAndServer,
  testRunAuthed,
}
export type { HomeScreenStore, ServerAnswer, ServerRequest }
