import { HttpClient } from '@effect/platform'
import {
  type FhirRequest,
  RequestBody,
  Server,
  StoredResource,
  SubmittedBundle,
} from '@wildflowerhealthio/fhir-r4-in-process-server'
import { InstrumentedServer } from '@wildflowerhealthio/fhir-r4-in-process-server-test-helpers'
import {
  decodeFhirBaseUrl,
  SmartConnection,
  SmartRuntimeContext,
  smartRuntimeFor,
  type SmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart'
import { inProcessTransport } from '@wildflowerhealthio/fhir-r4-react/smart/in-process'
import { HttpStatus } from '@wildflowerhealthio/fhir-r4/http'
import { type FhirResource, FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Effect, Layer, Option, Order, Schema } from 'effect'
import { createElement, type ReactElement } from 'react'

/**
 * The FHIR server the tests drive the app over end to end:
 * `fhir-r4-in-process-server`, instrumented by its test helpers and paged
 * small, behind a transport that notes the token each write carries. The real
 * `smartRuntimeFor` reads and writes over it.
 */

const SERVER_URL = 'http://127.0.0.1:8080'
const ACCESS_TOKEN = 'tok-lift'

/** The connection a launch naming `patientId` (`null` for none) makes to the server. */
const connectionFor = (patientId: string | null): SmartConnection =>
  new SmartConnection({
    fhirBaseUrl: decodeFhirBaseUrl(SERVER_URL),
    accessToken: Option.some(ACCESS_TOKEN),
    launchPatientId: Option.fromNullable(patientId),
    grantedScopes: [],
  })

/** The part of a resource the tests key it by. */
const KeyedResource = Schema.Struct({ resourceType: Schema.String, id: Schema.String })
const keyedResourceOf = Schema.decodeUnknownSync(KeyedResource)

const resourceTypeOfWire = (wire: unknown): string => keyedResourceOf(wire).resourceType

const idsOf = (batch: readonly unknown[] | undefined): readonly string[] =>
  (batch ?? []).map((wire) => keyedResourceOf(wire).id)

/** The resource type a search query names, relative or absolute. */
const resourceTypeOfQuery = (query: string): string => {
  const relative = query.startsWith(`${SERVER_URL}/`) ? query.slice(SERVER_URL.length + 1) : query
  return relative.split('?')[0] ?? ''
}

const searchParamsOf = (query: string): URLSearchParams =>
  new URLSearchParams(query.slice(query.indexOf('?') + 1))

/** One write request the transport saw. */
interface RecordedRequest {
  readonly url: string
  readonly authorization: string | undefined
}

interface FakeFhirServer {
  /** Every search the readers issued, its URL under the server's base, in order. */
  readonly searches: readonly string[]
  /** Every read (`Type/id`) the readers issued, in order. */
  readonly reads: readonly string[]
  /** Every batch write that reached the transport, in order. */
  readonly requests: readonly RecordedRequest[]
  /** Every batch `Bundle`'s resources, one array per batch, in order. */
  readonly writes: readonly (readonly unknown[])[]
  /** The runtime of a launch naming `patientId` (`null` for none), its requests answered by this server. */
  readonly runtimeFor: (patientId: string | null) => SmartRuntime
  /**
   * What `render` makes of {@link FakeFhirServer.runtimeFor}'s runtime, with
   * the runtime provided to it, as `SmartHandshakeGate` provides it.
   */
  readonly underRuntime: (
    patientId: string | null,
    render: (runtime: SmartRuntime) => ReactElement
  ) => ReactElement
  readonly seedWire: (wire: unknown) => void
  /** Store a decoded resource as the app writes one: encoded to its wire JSON. */
  readonly seedResource: (resource: FhirResource) => void
  /** Every stored resource of `resourceType`, decoded through `schema`. */
  readonly stored: <A, I>(resourceType: string, schema: Schema.Schema<A, I>) => readonly A[]
  /** Refuse the first entry of `resourceType` the next batch carries, once. */
  readonly rejectOnce: (resourceType: string) => void
  /** Hold every batch from now on until the returned function is called. */
  readonly holdWrites: () => () => void
  /** Fail every search from now on, or only those whose query (`Type?…`) `matching` picks. */
  readonly failSearches: (matching?: (query: string) => boolean) => void
  /**
   * Apply the next `Bundle` and then lose its answer: the request fails in
   * transit, as when the connection drops after the server has written.
   */
  readonly loseNextResponse: () => void
  /** Lose the next `Bundle` on its way: nothing of it is applied, and the request fails in transit. */
  readonly loseNextRequest: () => void
  /** Fail every search made once the next `Bundle` has been received: the write is read for, the read after it fails. */
  readonly failSearchesAfterNextWrite: () => void
  /** The ids of the stored resources of `resourceType`, sorted. */
  readonly storedIds: (resourceType: string) => readonly string[]
}

/** How many matches the server puts on one search page: few, so paging is exercised. */
const PAGE_SIZE = 2

/** Whether `request` searches a type, rather than reading one resource. */
const isSearch = ({ method, target }: FhirRequest): boolean =>
  method === 'GET' && target.includes('?')

const isRead = (request: FhirRequest): boolean => request.method === 'GET' && !isSearch(request)

/** `server`, answering every search {@link PAGE_SIZE} matches at a time, whatever `_count` it asks for. */
const pagedSmall = (server: Server.Type): Server.Type => ({
  ...server,
  handle: (request) => {
    if (!isSearch(request)) return server.handle(request)
    const parameters = searchParamsOf(request.target)
    parameters.set('_count', String(PAGE_SIZE))
    return server.handle({
      ...request,
      target: `${resourceTypeOfQuery(request.target)}?${parameters.toString()}`,
    })
  },
})

/** The resources `request` writes when it is a Bundle: its entries', in order. */
const resourcesWrittenBy = (request: FhirRequest): Option.Option<readonly unknown[]> =>
  Option.map(SubmittedBundle.ofRequest(request), ({ entry }) =>
    entry.map(({ resource }) => resource)
  )

const encodeResource = Schema.encodeSync(FhirResourceSchema)

const decodeIdentifiedResource = Schema.decodeUnknownSync(StoredResource.IdentifiedResource)

/** Store `wire` on `server`, over whatever is at its address; throws when the server refuses it, since the seed is wrong. */
const storeOn = (server: Server.Type, wire: unknown): void => {
  const resource = decodeIdentifiedResource(wire)
  const { status, body } = Effect.runSync(
    server.handle({
      method: 'PUT',
      target: StoredResource.literalReferenceOf(resource),
      ifMatch: Option.none(),
      body: Option.some(RequestBody.Json({ json: wire })),
    })
  )
  if (!HttpStatus.isSuccess(status)) {
    throw new Error(`The server refused a seeded resource: ${JSON.stringify(body)}`)
  }
}

/** An in-process FHIR server holding nothing, and what the tests see and ask of it. */
const fakeFhirServer = (): FakeFhirServer => {
  const requests: RecordedRequest[] = []
  let rejectOnceType: string | null = null
  /** How many more entries of `rejectOnceType` pass before the one refused. */
  let rejectOnceAfter = 0
  let rejectsInNextBatch: (wire: unknown) => boolean = rejectsNone
  let held: Promise<void> = Promise.resolve()
  let failsSearch: (query: string) => boolean = failsNoSearch
  let nextResponseIsLost = false
  let nextRequestIsLost = false
  let searchesFailAfterNextWrite = false

  const refusalOf = (request: FhirRequest): Option.Option<InstrumentedServer.RefusalAnswer> => {
    if (searchesFail && isSearch(request)) {
      return Option.some({ status: 403, diagnostics: Option.none() })
    }
    const writesRejectedType =
      request.method !== 'GET' && request.target.split('/')[0] === rejectOnceType
    if (!writesRejectedType) return Option.none()
    rejectOnceType = null
    return Option.some({ status: 422, diagnostics: Option.none() })
  }

  const plainServer = Effect.runSync(
    Server.make({ baseUrl: new URL(SERVER_URL), seedResources: [] })
  )
  const server = Effect.runSync(
    InstrumentedServer.make(pagedSmall(plainServer), {
      refusalOf,
      holdUntil: (request) => {
        const heldNow = held
        return Option.isSome(SubmittedBundle.ofRequest(request))
          ? Effect.promise(() => heldNow)
          : Effect.void
      },
    })
  )

  /** Every request the app sent so far, in order. */
  const sentRequests = (): readonly FhirRequest[] =>
    Effect.runSync(server.loggedRequests).map(({ request }) => request)

  const storedOfType = (resourceType: string): readonly StoredResource.Type[] =>
    Effect.runSync(server.storedResources).filter(
      (resource) => resource.resourceType === resourceType
    )

  const seedWire = (wire: unknown): void => {
    storeOn(plainServer, wire)
  }

  /** The server's transport, noting each write's address and token, which a `FhirRequest` does not carry. */
  const transport = Layer.effect(
    HttpClient.HttpClient,
    Effect.map(HttpClient.HttpClient, (serverClient) =>
      // A client of its own, so it sees each request once the app has addressed it.
      HttpClient.make((request) => {
        if (request.method !== 'GET') {
          requests.push({ url: request.url, authorization: request.headers['authorization'] })
        }
        return serverClient.execute(request)
      })
    )
  ).pipe(Layer.provide(inProcessTransport(server)))

  const runtimeFor = (patientId: string | null): SmartRuntime =>
    smartRuntimeFor(connectionFor(patientId), transport)

  return {
    get searches() {
      return sentRequests()
        .filter(isSearch)
        .map(({ target }) => target)
    },
    get reads() {
      return sentRequests()
        .filter(isRead)
        .map(({ target }) => target)
    },
    requests,
    get writes() {
      return Arr.filterMap(sentRequests(), resourcesWrittenBy)
    },
    runtimeFor,
    underRuntime: (patientId, render) => {
      const runtime = runtimeFor(patientId)
      return createElement(SmartRuntimeContext, { value: runtime }, render(runtime))
    },
    seedWire,
    seedResource: (resource) => {
      seedWire(encodeResource(resource))
    },
    stored: (resourceType, schema) =>
      storedOfType(resourceType).map((resource) =>
        Schema.decodeUnknownSync(schema)(StoredResource.jsonOf(resource))
      ),
    rejectOnce: (resourceType, nth = 0) => {
      rejectOnceType = resourceType
      rejectOnceAfter = nth
    },
    rejectInNextBatch: (rejects) => {
      rejectsInNextBatch = rejects
    },
    holdWrites: () => {
      let release: (() => void) | undefined
      held = new Promise((resolve) => {
        release = resolve
      })
      return () => {
        release?.()
        held = Promise.resolve()
      }
    },
    failSearchesAfterNextWrite: () => {
      searchesFailAfterNextWrite = true
    },
    loseNextRequest: () => {
      nextRequestIsLost = true
    },
    loseNextResponse: () => {
      nextResponseIsLost = true
    },
    failSearches: (matching = failsEverySearch) => {
      failsSearch = matching
    },
    storedIds: (resourceType) =>
      storedOfType(resourceType)
        .map(({ id }) => id)
        .toSorted(Order.string),
  }
}

export {
  ACCESS_TOKEN,
  type FakeFhirServer,
  fakeFhirServer,
  idsOf,
  resourceTypeOfQuery,
  resourceTypeOfWire,
  searchParamsOf,
  SERVER_URL,
}
