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
  HomeScreenText,
  makeHomeScreenResource,
  SignedInFhirBase,
  storedHomeScreenOf,
} from '@wildflowerhealthio/apps-core-js'
import { Effect, Either, Layer, Option, Schema } from 'effect'
import type { ReactNode } from 'react'
import { vi } from 'vite-plus/test'

import { type RunAuthed, sliceRuntimeLayer } from './router-context.ts'

/** Where the page's authed requests go, and the FHIR base it is signed in to. */
const SERVER_ORIGIN = 'https://server.example'

/** Where the server's own catalog is read, if it publishes one. */
const SERVER_CATALOG_URL = `${SERVER_ORIGIN}/apps`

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
 * answers each request with `answerServer`, and its own catalog with
 * `serverCatalogApps`, or `404` when it publishes none. Gives every request
 * the server was sent, in order, but those for its catalog.
 */
const stubCatalogAndServer = (
  catalogApps: AppCatalog.Catalog,
  answerServer: ServerAnswer,
  serverCatalogApps: Option.Option<AppCatalog.Catalog> = Option.none()
): ServerRequest[] => {
  const serverRequests: ServerRequest[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((input, init) => {
      const url = requestedUrlOf(input)
      if (url.href === AppCatalog.CATALOG_URL) return Promise.resolve(Response.json(catalogApps))
      if (url.href === SERVER_CATALOG_URL) {
        return Promise.resolve(
          Option.match(serverCatalogApps, {
            onNone: () => new Response(null, { status: 404 }),
            onSome: (apps) => Response.json(apps),
          })
        )
      }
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
  ...makeHomeScreenResource(SERVER_ORIGIN, homeScreen),
  id: 'home',
  meta: { versionId: String(versionId) },
})

/** `body` as the server answers FHIR JSON. */
const json = (body: object, status = 200): Response =>
  Response.json(body, { status, headers: { 'content-type': 'application/fhir+json' } })

const decodeResourceJson = Schema.decodeUnknownSync(
  Schema.Record({ key: Schema.String, value: Schema.Unknown })
)

/** A stored `Basic`, read for what a search matches on. */
const SearchedFields = Schema.Struct({
  id: Schema.String,
  code: Schema.optional(
    Schema.Struct({
      coding: Schema.Array(
        Schema.Struct({
          system: Schema.optional(Schema.String),
          code: Schema.optional(Schema.String),
        })
      ),
    })
  ),
  subject: Schema.optional(Schema.Struct({ reference: Schema.String })),
})
const decodeSearchedFields = Schema.decodeUnknownSync(SearchedFields)

/**
 * Whether `resource` matches the search `search`, as #2047 found the server
 * matches: `code=<system>|<code>` against any coding; `subject` written
 * absolute matches only that exact reference, written relative
 * (`Person/owner`) matches any reference ending in it.
 */
const matchesSearch = (resource: Record<string, unknown>, search: URLSearchParams): boolean => {
  const { code, subject } = decodeSearchedFields(resource)
  const wantedCode = search.get('code')
  const wantedSubject = search.get('subject')
  const codeMatches =
    wantedCode === null ||
    (code?.coding ?? []).some(({ system, code: value }) => `${system}|${value}` === wantedCode)
  const subjectMatches =
    wantedSubject === null ||
    (/^https?:/.test(wantedSubject)
      ? subject?.reference === wantedSubject
      : subject?.reference === wantedSubject ||
        (subject?.reference.endsWith(`/${wantedSubject}`) ?? false))
  return codeMatches && subjectMatches
}

/** A server's `Basic` endpoints, and what they hold. */
interface HomeScreenStore {
  /** Answers a request to `/Basic…`, or `None` for any other. */
  readonly answer: (request: ServerRequest) => Option.Option<Response>
  /** The home screen of the resource `home`, as the launcher reads it; `None` before any write. */
  readonly storedHomeScreen: () => Option.Option<HomeScreen.Type>
  /** The stored resource `home` as JSON, as the server would answer it. */
  readonly storedResource: () => Option.Option<Record<string, unknown>>
  /** Stores `homeScreen` as a later version of `home`, as another tab's write would. */
  readonly changeElsewhere: (homeScreen: HomeScreen.Type) => void
  /** Every write it was sent: method, path and the `If-Match` it carried, if any. */
  readonly writes: () => readonly {
    readonly method: string
    readonly path: string
    readonly ifMatch: string | null
  }[]
}

/**
 * `Basic` kept as PR #2047 found the server keeps it, starting with
 * `initial` (a home screen, or a resource as stored) as `home` at version 1,
 * or nothing:
 *
 * - `GET /Basic?code=…&subject=…` finds what {@link matchesSearch} matches;
 * - `POST /Basic` creates (`201`, a new id, version 1), unless
 *   `If-None-Exist` names a search that finds one: then `200` with it;
 * - `PUT /Basic/{id}` stores the body as the next version (`200`), or `412`
 *   when `If-Match` names another version; a missing `If-Match` is accepted,
 *   so a launcher that forgot it would pass unseen but for
 *   {@link HomeScreenStore.writes}.
 */
const homeScreenStore = (
  initial: Option.Option<HomeScreen.Type | Record<string, unknown>>
): HomeScreenStore => {
  const stored = new Map<
    string,
    { readonly version: number; readonly resource: Record<string, unknown> }
  >()
  const writes: { method: string; path: string; ifMatch: string | null }[] = []
  let created = 0
  const store = (
    id: string,
    version: number,
    body: Record<string, unknown>
  ): Record<string, unknown> => {
    const resource = { ...body, id, meta: { versionId: String(version) } }
    stored.set(id, { version, resource })
    return resource
  }
  Option.map(initial, (homeScreenOrResource) =>
    'entries' in homeScreenOrResource && globalThis.Array.isArray(homeScreenOrResource.entries)
      ? store('home', 1, storedHomeScreenResource(HomeScreen.make(homeScreenOrResource.entries), 1))
      : store('home', 1, homeScreenOrResource)
  )
  const searchset = (search: URLSearchParams): Response =>
    json({
      resourceType: 'Bundle',
      type: 'searchset',
      entry: [...stored.values()]
        .filter(({ resource }) => matchesSearch(resource, search))
        .map(({ resource }) => ({ resource, search: { mode: 'match' } })),
    })
  return {
    answer: ({ method, path, search, headers, body }) => {
      if (!path.startsWith('/Basic')) return Option.none()
      if (method === 'GET') return Option.some(searchset(search))
      writes.push({ method, path, ifMatch: headers.get('if-match') })
      if (method === 'POST') {
        const condition = headers.get('if-none-exist')
        const found =
          condition === null
            ? undefined
            : [...stored.values()].find(({ resource }) =>
                matchesSearch(resource, new URLSearchParams(condition))
              )
        if (found !== undefined) return Option.some(json(found.resource))
        created += 1
        return Option.some(
          json(
            store(
              created === 1 && !stored.has('home') ? 'home' : `home-${created}`,
              1,
              decodeResourceJson(body)
            ),
            201
          )
        )
      }
      const id = path.split('/').at(-1) ?? ''
      const current = stored.get(id)
      const ifMatch = headers.get('if-match')
      if (ifMatch !== null && ifMatch !== `W/"${current?.version ?? 0}"`) {
        return Option.some(json({ resourceType: 'OperationOutcome', issue: [] }, 412))
      }
      const version = (current?.version ?? 0) + 1
      return Option.some(
        json(store(id, version, decodeResourceJson(body)), current === undefined ? 201 : 200)
      )
    },
    storedHomeScreen: () =>
      Option.fromNullable(stored.get('home')).pipe(
        Option.flatMap(({ resource }) => Either.getRight(storedHomeScreenOf(resource))),
        Option.flatMap(({ text }) =>
          HomeScreenText.$is('Readable')(text) ? Option.some(text.homeScreen) : Option.none()
        )
      ),
    storedResource: () =>
      Option.fromNullable(stored.get('home')).pipe(Option.map(({ resource }) => resource)),
    changeElsewhere: (homeScreen) => {
      const version = (stored.get('home')?.version ?? 0) + 1
      store('home', version, makeHomeScreenResource(SERVER_ORIGIN, homeScreen))
    },
    writes: () => writes,
  }
}

/** What a server that has everything the launcher needs advertises. */
const advertisingEverything = ({ path }: Pick<ServerRequest, 'path'>): Option.Option<Response> => {
  if (path === '/.well-known/smart-configuration') {
    return Option.some(
      Response.json({ registration_endpoint: `${SERVER_ORIGIN}/authorization/register` })
    )
  }
  if (path === '/metadata') {
    return Option.some(
      json({
        resourceType: 'CapabilityStatement',
        rest: [{ operation: [{ name: 'set-context' }] }],
      })
    )
  }
  return Option.none()
}

/** Renders `ui` in a fresh query client that retries nothing, and gives the client. */
const renderWithQueryClient = (ui: ReactNode): QueryClient => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
  return queryClient
}

export {
  advertisingEverything,
  holdingNoClient,
  homeScreenStore,
  renderWithQueryClient,
  requestedUrlOf,
  SERVER_CATALOG_URL,
  SERVER_ORIGIN,
  storedHomeScreenResource,
  stubCatalogAndServer,
  testRunAuthed,
}
export type { HomeScreenStore, ServerAnswer, ServerRequest }
