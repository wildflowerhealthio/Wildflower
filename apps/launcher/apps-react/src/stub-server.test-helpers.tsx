/**
 * A server for the pages' tests: their authed requests go to
 * {@link SERVER_ORIGIN} over the global `fetch` the test stubs, as the
 * launcher's transport sends them to the session's server, and so does the
 * read of its own catalog. {@link homeScreenStore} keeps a home screen as the
 * server's `Basic` endpoints do; {@link listingClients} answers its list of
 * clients, {@link listingPatients} its patients and
 * {@link servingServerCatalog} its catalog.
 */

import { FetchHttpClient, HttpClient, HttpClientRequest } from '@effect/platform'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import {
  HomeScreen,
  HomeScreenText,
  makeHomeScreenResource,
  SERVER_CATALOG_SOFTWARE_IDS,
  type SetUpApp,
  SignedInFhirBase,
  storedHomeScreenOf,
} from '@wildflowerhealthio/apps-core-js'
import { Effect, Either, Layer, Option, Schema } from 'effect'
import type { ReactNode } from 'react'
import { vi } from 'vite-plus/test'

import serverCatalogJson from '../../../host/wildflower-server/wildflower-server-rust/catalog/apps.json' with { type: 'json' }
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

/** A request the page sent: its URL, method, path, query, headers and JSON body, if any. */
interface ServerRequest {
  /** Where it went: {@link SERVER_ORIGIN}, unless the page fetched from somewhere else. */
  readonly url: URL
  /** Whether it was sent with no credentials, as a public read is. */
  readonly omitsCredentials: boolean
  readonly method: string
  readonly path: string
  readonly search: URLSearchParams
  readonly headers: Headers
  readonly body: unknown
}

/** How the stubbed server answers one request: at once, or when the promise settles. */
type ServerAnswer = (request: ServerRequest) => Response | Promise<Response>

/**
 * Stubs the global `fetch`: the server answers each request with
 * `answerServer`; any other address fails, as offline. Gives every request
 * the page sent, wherever it went, in order.
 */
const stubServer = (answerServer: ServerAnswer): ServerRequest[] => {
  const serverRequests: ServerRequest[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((input, init) => {
      const url = requestedUrlOf(input)
      const sentBody = init?.body
      const request: ServerRequest = {
        url,
        omitsCredentials: init?.credentials === 'omit',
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
      if (url.origin !== SERVER_ORIGIN) return Promise.reject(new TypeError('Failed to fetch'))
      return Promise.resolve(answerServer(request))
    })
  )
  return serverRequests
}

/** A server that serves nothing else: every request is a `404`. */
const servingNothingElse: ServerAnswer = () => new Response('Not Found', { status: 404 })

/** The apps a Wildflower server's own catalog lists, each as a new server sets it up. */
const serverCatalogSetUpApps: readonly SetUpApp[] = serverCatalogJson.map((entry) => ({
  softwareId: entry.id,
  clientId: entry.preassignedCredentials.clientId,
  name: entry.name,
  launchPage: entry.launchUrl,
  logo: Option.some(entry.iconUrl),
}))

/** The App Catalog, as a new server sets it up. */
const APP_CATALOG = Option.getOrThrow(
  Option.fromNullable(
    serverCatalogSetUpApps.find(
      ({ softwareId }) => softwareId === SERVER_CATALOG_SOFTWARE_IDS.appCatalog
    )
  )
)

/** The Server Docs, as a new server sets them up. */
const SERVER_DOCS = Option.getOrThrow(
  Option.fromNullable(
    serverCatalogSetUpApps.find(
      ({ softwareId }) => softwareId === SERVER_CATALOG_SOFTWARE_IDS.serverDocs
    )
  )
)

/** The home screen a first run on a new server writes: the App Catalog, then the Server Docs. */
const FIRST_HOME_SCREEN = HomeScreen.make([
  HomeScreen.makeApp(APP_CATALOG.softwareId),
  HomeScreen.makeApp(SERVER_DOCS.softwareId),
])

/** `setUpApp`'s client, as `GET /authorization/clients` lists it. */
const listedClientOf = (setUpApp: SetUpApp): object => ({
  clientId: setUpApp.clientId,
  name: setUpApp.name,
  kind: 'public',
  redirectUris: [],
  allowedScopes: [],
  allowedGrantTypes: ['authorization_code'],
  registeredAt: '2026-12-31T12:00:00Z',
  disabledAt: null,
  softwareId: setUpApp.softwareId,
  initiateLoginUri: setUpApp.launchPage,
  ...Option.match(setUpApp.logo, { onNone: () => ({}), onSome: (logoUri) => ({ logoUri }) }),
  essential: false,
  kept: null,
  refreshPolicy: { idleTtlSeconds: null, maxTtlSeconds: null, endsWithBrowserSession: false },
})

/** A server whose list of clients holds the clients of `setUpApps`, and the launcher's own. */
const listingClients =
  (setUpApps: readonly SetUpApp[]) =>
  ({ method, path }: Pick<ServerRequest, 'method' | 'path'>): Option.Option<Response> =>
    method === 'GET' && path === '/authorization/clients'
      ? Option.some(
          Response.json([
            {
              ...listedClientOf({ ...APP_CATALOG, clientId: 'launcher' }),
              name: 'Wildflower Launcher',
              softwareId: null,
            },
            ...setUpApps.map(listedClientOf),
          ])
        )
      : Option.none()

/** A server that serves a Wildflower server's own catalog at `GET /apps`. */
const servingServerCatalog = ({
  method,
  path,
}: Pick<ServerRequest, 'method' | 'path'>): Option.Option<Response> =>
  method === 'GET' && path === '/apps'
    ? Option.some(Response.json(serverCatalogJson))
    : Option.none()

/** A server whose `Patient` search answers `patients`, each a `Patient` resource. */
const listingPatients =
  (patients: readonly object[]) =>
  ({ method, path }: Pick<ServerRequest, 'method' | 'path'>): Option.Option<Response> =>
    method === 'GET' && path === '/Patient'
      ? Option.some(
          Response.json(
            {
              resourceType: 'Bundle',
              type: 'searchset',
              entry: patients.map((resource) => ({ resource, search: { mode: 'match' } })),
            },
            { headers: { 'content-type': 'application/fhir+json' } }
          )
        )
      : Option.none()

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
  APP_CATALOG,
  FIRST_HOME_SCREEN,
  homeScreenStore,
  listingClients,
  listingPatients,
  renderWithQueryClient,
  requestedUrlOf,
  SERVER_DOCS,
  SERVER_ORIGIN,
  serverCatalogSetUpApps,
  servingNothingElse,
  servingServerCatalog,
  storedHomeScreenResource,
  stubServer,
  testRunAuthed,
}
export type { HomeScreenStore, ServerAnswer, ServerRequest }
