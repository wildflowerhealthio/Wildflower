/**
 * A Wildflower server and the site's own files, for tests: a `fetch` that
 * answers for both, keeping the clients the site registers and deletes.
 */

import { Schema } from 'effect'
import serverCatalogJson from '../../../host/wildflower-server/wildflower-server-rust/catalog/apps.json' with { type: 'json' }

import catalogJson from '../public/apps.json' with { type: 'json' }
import type { BootPage } from './server-session/boot.ts'

/** The stub server's FHIR base. */
const SERVER_URL = 'https://hopper.relay.example'

/** A request the stub server got at its authorization API. */
interface AuthorizedRequest {
  readonly method: string
  readonly path: string
  readonly bearer: string | null
  readonly body: unknown
}

/** The stub server: its `fetch`, and what reached its authorization API. */
interface StubServer {
  readonly fetch: typeof globalThis.fetch
  readonly requests: readonly AuthorizedRequest[]
}

/** How a {@link stubServer} differs from a new server with nothing added. */
interface StubServerOptions {
  /** Each client it starts with: its id, and the catalog entry it was registered for. */
  readonly clients?: Readonly<Record<string, string | null>>
  /** Answers a request at its authorization API in the server's place; `undefined` leaves it to the server. */
  readonly answer?: (request: AuthorizedRequest) => Response | undefined
  /** What its SMART configuration waits for before it answers. */
  readonly beforeDiscovery?: () => Promise<unknown>
  /** Whether its own catalog can be read, asked at each read. */
  readonly serverCatalogAnswers?: () => boolean
  /** Whether it makes each change but answers that it failed. */
  readonly losesAnswersToChanges?: boolean
  /** What its SMART configuration says beyond, or instead of, a Wildflower server's. */
  readonly configuration?: Readonly<Record<string, unknown>>
  /** The document the site itself serves as its catalog: the committed one by default. */
  readonly catalogText?: string
}

const urlOf = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') return input
  return input instanceof URL ? input.href : input.url
}

/** A client as `GET /authorization/clients` lists it. */
const listedClientOf = ([clientId, softwareId]: readonly [string, string | null]): object => ({
  clientId,
  name: clientId,
  kind: 'public',
  redirectUris: [],
  allowedScopes: [],
  allowedGrantTypes: ['authorization_code'],
  registeredAt: '2026-12-31T12:00:00Z',
  disabledAt: null,
  softwareId,
  essential: false,
  kept: null,
  refreshPolicy: { idleTtlSeconds: null, maxTtlSeconds: null, endsWithBrowserSession: false },
})

/** What the stub server reads of the metadata a client is registered with. */
const decodeMetadata = Schema.decodeUnknownSync(
  Schema.Struct({ client_id: Schema.String, software_id: Schema.String })
)

const stubServer = ({
  clients: startingClients = {},
  answer = () => undefined,
  beforeDiscovery = () => Promise.resolve(),
  serverCatalogAnswers = () => true,
  losesAnswersToChanges = false,
  configuration = {},
  catalogText = JSON.stringify(catalogJson),
}: StubServerOptions = {}): StubServer => {
  const clients = new Map(Object.entries(startingClients))
  const requests: AuthorizedRequest[] = []
  const answerAuthorized = (request: AuthorizedRequest): Response => {
    const { method, path, body } = request
    if (method === 'GET' && path === '/authorization/clients') {
      return Response.json([...clients].map(listedClientOf))
    }
    if (method === 'POST') {
      const { client_id: clientId, software_id: softwareId } = decodeMetadata(body)
      clients.set(clientId, softwareId)
      return Response.json({ client_id: clientId, software_id: softwareId }, { status: 201 })
    }
    clients.delete(decodeURIComponent(path.split('/').at(-1) ?? ''))
    return new Response(null, { status: 204 })
  }
  return {
    requests,
    fetch: async (input, init) => {
      const url = urlOf(input)
      if (!url.startsWith(SERVER_URL)) return new Response(catalogText)
      const path = url.slice(SERVER_URL.length)
      if (path === '/apps') {
        return serverCatalogAnswers()
          ? Response.json(serverCatalogJson)
          : new Response(null, { status: 503 })
      }
      if (path === '/.well-known/smart-configuration') {
        await beforeDiscovery()
        return Response.json({
          issuer: SERVER_URL,
          authorization_endpoint: `${SERVER_URL}/oauth/authorize`,
          authorization_response_iss_parameter_supported: true,
          token_endpoint: `${SERVER_URL}/oauth/token`,
          wildflower_authorization_api: `${SERVER_URL}/authorization/`,
          capabilities: ['wildflower-server'],
          ...configuration,
        })
      }
      if (path === '/oauth/token') {
        return Response.json({ access_token: 'the-token', token_type: 'Bearer', expires_in: 900 })
      }
      const bodyText = await new Response(init?.body).text()
      const request: AuthorizedRequest = {
        method: init?.method ?? 'GET',
        path,
        bearer: new Headers(init?.headers).get('authorization'),
        body: bodyText === '' ? undefined : JSON.parse(bodyText),
      }
      requests.push(request)
      const answered = answer(request) ?? answerAuthorized(request)
      return losesAnswersToChanges && request.method !== 'GET'
        ? new Response(null, { status: 502 })
        : answered
    },
  }
}

/** A page at `path` over `server`, whose `history` and `navigate` move it and whose `left` is where it went. */
interface StubPage extends BootPage {
  readonly navigate: (path: string) => void
  readonly url: () => string
  /** Every address the page left for. */
  readonly left: readonly string[]
  readonly stored: Map<string, string>
  /** How many times something was stored, whatever became of it. */
  readonly timesStored: () => number
}

const stubPage = (path: string, server: StubServer): StubPage => {
  let current = new URL(path, 'https://app-catalog.wildflowerhealth.io')
  const left: string[] = []
  const stored = new Map<string, string>()
  let timesStored = 0
  return {
    left,
    stored,
    timesStored: () => timesStored,
    navigate: (next) => {
      current = new URL(next, current)
    },
    url: () => `${current.pathname}${current.search}${current.hash}`,
    fetch: server.fetch,
    crypto: globalThis.crypto,
    sessionStorage: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => {
        timesStored += 1
        stored.set(key, value)
      },
      removeItem: (key) => {
        stored.delete(key)
      },
    },
    location: {
      get href() {
        return current.href
      },
      get pathname() {
        return current.pathname
      },
      get search() {
        return current.search
      },
      get hash() {
        return current.hash
      },
      protocol: 'https:',
      assign: (url) => {
        left.push(String(url))
      },
    },
    history: {
      replaceState: (_state, _title, url) => {
        current = new URL(String(url), current)
      },
    },
  }
}

export { SERVER_URL, stubPage, stubServer }
export type { AuthorizedRequest, StubPage, StubServer, StubServerOptions }
