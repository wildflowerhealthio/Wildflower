import { HttpClient, HttpClientError } from '@effect/platform'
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
import { FhirResourceSchema } from '@wildflowerhealthio/fhir-r4/resources'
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
  /** Every written `Bundle`'s resources, one array per `Bundle`, in order. */
  readonly writes: readonly (readonly unknown[])[]
  /** Every written `Bundle`'s type, `batch` or `transaction`, in the order of {@link FakeFhirServer.writes}. */
  readonly writeTypes: readonly SubmittedBundle.Type['type'][]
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
  /**
   * Store a resource as the app writes one: a decoded resource encoded to its
   * wire JSON, and anything else (a decoded resource with fields changed by
   * hand, say) as its JSON.
   */
  readonly seedResource: (resource: unknown) => void
  /** Every stored resource of `resourceType`, in the order each was first stored, decoded through `schema`. */
  readonly stored: <A, I>(resourceType: string, schema: Schema.Schema<A, I>) => readonly A[]
  /**
   * Refuse one entry of `resourceType` a `Bundle` carries, once: the first,
   * or the `nth` (from 0) of that type. In a batch that entry alone is
   * refused; a transaction that carries it is refused whole and writes
   * nothing.
   */
  readonly rejectOnce: (resourceType: string, nth?: number) => void
  /**
   * Refuse every entry of the next `Bundle` whose resource `rejects`, for
   * that `Bundle` only: those entries alone in a batch, and a transaction
   * that carries any of them whole, which then writes nothing.
   */
  readonly rejectInNextBatch: (rejects: (wire: unknown) => boolean) => void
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

/** A Bundle's entries are all accepted unless a test says otherwise. */
const rejectsNone = (): boolean => false

/** No search fails. */
const failsNoSearch = (): boolean => false

/** Every search fails. */
const failsEverySearch = (): boolean => true

/** The resource an entry request carries, when it carries one. */
const resourceOfRequest = ({ body }: FhirRequest): Option.Option<unknown> =>
  Option.map(Option.filter(body, RequestBody.$is('Json')), ({ json }) => json)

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

const isDecodedResource = Schema.is(FhirResourceSchema)

const decodeIdentifiedResource = Schema.decodeUnknownSync(StoredResource.IdentifiedResource)

/** The address a resource's JSON names, `Type/id`, when it names one. */
const addressOfWire = (wire: unknown): Option.Option<string> =>
  Option.map(
    Schema.decodeUnknownOption(StoredResource.IdentifiedResource)(wire),
    ({ resourceType, id }) => `${resourceType}/${id}`
  )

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
  /** What the Bundle being answered refuses of {@link rejectInNextBatch}'s, and its type. */
  let answering: {
    readonly type: SubmittedBundle.Type['type']
    readonly rejects: (wire: unknown) => boolean
  } = { type: 'batch', rejects: rejectsNone }
  let held: Promise<void> = Promise.resolve()
  let failsSearch: (query: string) => boolean = failsNoSearch
  let nextResponseIsLost = false
  let nextRequestIsLost = false
  let searchesFailAfterNextWrite = false

  /** Whether an entry of `resourceType` is the one {@link FakeFhirServer.rejectOnce} refuses, counting it if not. */
  const isRejectedOnce = (resourceType: string): boolean => {
    if (resourceType !== rejectOnceType) return false
    if (rejectOnceAfter > 0) {
      rejectOnceAfter -= 1
      return false
    }
    rejectOnceType = null
    return true
  }

  const refusalOf = (request: FhirRequest): Option.Option<InstrumentedServer.RefusalAnswer> => {
    if (isSearch(request)) {
      return failsSearch(request.target)
        ? Option.some({ status: 403, diagnostics: Option.none() })
        : Option.none()
    }
    if (request.method === 'GET') return Option.none()
    const refused =
      Option.exists(resourceOfRequest(request), answering.rejects) ||
      isRejectedOnce(request.target.split('/')[0] ?? '')
    if (!refused) return Option.none()
    // A server refuses a transaction whole with a `400`, and a batch's entry alone with a `422`.
    return Option.some({
      status: answering.type === 'transaction' ? 400 : 422,
      diagnostics: Option.none(),
    })
  }

  /** The Bundle `request` is, once its hold ends: what it refuses is settled just before it is answered. */
  const settleAnswering = (request: FhirRequest): Effect.Effect<void> =>
    Effect.sync(() => {
      Option.map(SubmittedBundle.ofRequest(request), ({ type }) => {
        answering = { type, rejects: rejectsInNextBatch }
        rejectsInNextBatch = rejectsNone
      })
    })

  const plainServer = Effect.runSync(
    Server.make({ baseUrl: new URL(SERVER_URL), seedResources: [] })
  )
  const server = Effect.runSync(
    InstrumentedServer.make(pagedSmall(plainServer), {
      refusalOf,
      holdUntil: (request) => {
        const heldNow = held
        return Option.isSome(SubmittedBundle.ofRequest(request))
          ? Effect.promise(() => heldNow).pipe(Effect.zipRight(settleAnswering(request)))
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

  /** The address of each seeded resource, in the order the test seeded them. */
  const seededAddresses: string[] = []

  const seedWire = (wire: unknown): void => {
    storeOn(plainServer, wire)
    Option.map(addressOfWire(wire), (address) => seededAddresses.push(address))
  }

  /**
   * Where each stored resource stands in the order they were first stored:
   * the seeds, then each Bundle's entries. The server itself keeps no order.
   */
  const firstStoredRankOf = (): ((resource: StoredResource.Type) => number) => {
    const addresses = Arr.dedupe([
      ...seededAddresses,
      ...Arr.filterMap(Arr.filterMap(sentRequests(), resourcesWrittenBy).flat(), addressOfWire),
    ])
    const rankByAddress = new Map(addresses.map((address, rank) => [address, rank]))
    return ({ resourceType, id }) =>
      rankByAddress.get(`${resourceType}/${id}`) ?? Number.POSITIVE_INFINITY
  }

  /**
   * The server's transport, noting each write's address and token, which a
   * `FhirRequest` does not carry, and losing a write or its answer in transit
   * when told to.
   */
  const transport = Layer.effect(
    HttpClient.HttpClient,
    Effect.map(HttpClient.HttpClient, (serverClient) =>
      // A client of its own, so it sees each request once the app has addressed it.
      HttpClient.make((request) => {
        if (request.method === 'GET') return serverClient.execute(request)
        requests.push({ url: request.url, authorization: request.headers['authorization'] })
        const lostInTransit = Effect.fail(
          new HttpClientError.RequestError({ request, reason: 'Transport' })
        )
        if (nextRequestIsLost) {
          nextRequestIsLost = false
          return lostInTransit
        }
        if (searchesFailAfterNextWrite) failsSearch = failsEverySearch
        const responseIsLost = nextResponseIsLost
        nextResponseIsLost = false
        return responseIsLost
          ? Effect.zipRight(serverClient.execute(request), lostInTransit)
          : serverClient.execute(request)
      })
    )
  ).pipe(Layer.provide(inProcessTransport(server)))

  /** Every Bundle the server received, in order. */
  const receivedBundles = (): readonly SubmittedBundle.Type[] =>
    Arr.filterMap(sentRequests(), SubmittedBundle.ofRequest)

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
    get writeTypes() {
      return receivedBundles().map(({ type }) => type)
    },
    runtimeFor,
    underRuntime: (patientId, render) => {
      const runtime = runtimeFor(patientId)
      return createElement(SmartRuntimeContext, { value: runtime }, render(runtime))
    },
    seedWire,
    seedResource: (resource) => {
      seedWire(
        isDecodedResource(resource)
          ? encodeResource(resource)
          : (JSON.parse(JSON.stringify(resource)) as unknown)
      )
    },
    stored: (resourceType, schema) =>
      Arr.sort(storedOfType(resourceType), Order.mapInput(Order.number, firstStoredRankOf())).map(
        (resource) => Schema.decodeUnknownSync(schema)(StoredResource.jsonOf(resource))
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
    failSearches: (matching = failsEverySearch) => {
      failsSearch = matching
    },
    loseNextResponse: () => {
      nextResponseIsLost = true
    },
    loseNextRequest: () => {
      nextRequestIsLost = true
    },
    failSearchesAfterNextWrite: () => {
      searchesFailAfterNextWrite = true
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
