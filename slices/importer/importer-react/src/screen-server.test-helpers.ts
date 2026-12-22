/**
 * The FHIR server the screen tests drive the importer over:
 * `fhir-r4-in-process-server`, behind a wrapper that records every request
 * in one ordered log and can refuse a write, fail a search or hold a
 * transaction.
 *
 * @remarks
 * The log is this module's, cleared by {@link clearRecorded} before each
 * test; each test file loads its own copy of the module.
 *
 * @packageDocumentation
 */
import {
  type FhirRequest,
  type FhirResponse,
  RequestBody,
  Server,
  StoredResource,
} from '@wildflowerhealthio/fhir-r4-in-process-server'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  IN_PROCESS_BASE_URL,
  inProcessSmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart/in-process'
import { Effect, Option, Schema } from 'effect'

import type { StoredSourceFile } from './screen-fixtures.ts'

/** Every request the server was sent since {@link clearRecorded}, in order. */
const recorded: RecordedRequest[] = []

/** The `type` of every Bundle `POST`ed to the base since {@link clearRecorded}, in order. */
const submittedBundles: string[] = []

/** Empty the request log and the submitted bundles. */
const clearRecorded = (): void => {
  recorded.length = 0
  submittedBundles.length = 0
}

/** The `type` of every Bundle submitted so far, in order: `batch` for a read, `transaction` for a write. */
const bundleTypes = (): readonly string[] => [...submittedBundles]

/** One request the server was sent, or one entry of a Bundle it was sent: method, url, and body as JSON text. */
interface RecordedRequest {
  readonly method: string
  readonly url: string
  readonly body: string
}

/** The write requests recorded so far, in order. */
const writes = (): readonly RecordedRequest[] =>
  recorded.filter((request) => request.method === 'PUT' || request.method === 'POST')

/** Whether a write is a FHIR resource write (a Patient or Observation), not the source file. */
const isResourceWrite = (write: RecordedRequest): boolean =>
  write.url.includes('/Patient/') || write.url.includes('/Observation/')

/**
 * The read requests recorded so far, each as `read <Type>` or
 * `search <Type>?<sorted parameter names>`.
 */
const reads = (): readonly string[] =>
  recorded
    .filter((request) => request.method === 'GET' || request.method === 'SEARCH')
    .map((request) => {
      const [path = '', query] = request.url.split('?')
      const segments = path.split('/').filter((segment) => segment !== '' && segment !== '_search')
      if (query === undefined) return `read ${segments.at(-2) ?? ''}`
      const names = [...new URLSearchParams(query).keys()].toSorted().join('&')
      return `search ${segments.at(-1) ?? ''}?${names}`
    })

/** The `meta.source` a written resource carries, decoded rather than read off `any`. */
const MetaSourceWire = Schema.Struct({ meta: Schema.Struct({ source: Schema.String }) })
const metaSourceOf = (body: string): string =>
  Schema.decodeUnknownSync(MetaSourceWire)(JSON.parse(body)).meta.source

/** The last path segment of a request URL — a resource's logical id on a PUT/GetById. */
const idFromUrl = (url: string): string => {
  const path = url.split('?')[0] ?? url
  const segments = path.split('/')
  return segments[segments.length - 1] ?? ''
}

/** Just enough of a written resource for a test to tell which one it is. */
const WrittenResource = Schema.Struct({
  resourceType: Schema.String,
  id: Schema.String,
  identifier: Schema.optionalWith(
    Schema.Array(Schema.Struct({ system: Schema.String, value: Schema.String })),
    { default: () => [] }
  ),
  name: Schema.optionalWith(
    Schema.Array(Schema.Struct({ family: Schema.optional(Schema.String) })),
    { default: () => [] }
  ),
})
const writtenResourceOf = Schema.decodeUnknownSync(WrittenResource)

const decodeSeed = Schema.decodeUnknownSync(Schema.Array(StoredResource.IdentifiedResource))

/** What the log reads off a Bundle `POST`ed to the base: its `type`, and each entry's request and resource. */
const SubmittedBundle = Schema.Struct({
  type: Schema.String,
  entry: Schema.Array(
    Schema.Struct({
      request: Schema.Struct({ method: Schema.String, url: Schema.String }),
      resource: Schema.optional(Schema.Unknown),
    })
  ),
})
const decodeSubmittedBundle = Schema.decodeUnknownSync(SubmittedBundle)

/** `json` as the log keeps a body: its text, or the empty string when there is none. */
const bodyText = (json: unknown): string => (json === undefined ? '' : JSON.stringify(json))

/** The JSON body `request` carries, if it carries one. */
const jsonOf = (request: FhirRequest): unknown =>
  Option.getOrUndefined(request.body.pipe(Option.filter(RequestBody.$is('Json'))))?.json

/** An answer of the error status `status`, saying `diagnostics`. */
const refusal = (status: number, diagnostics: string): FhirResponse => ({
  status,
  body: {
    resourceType: 'OperationOutcome',
    issue: [{ severity: 'error', code: 'processing', diagnostics }],
  },
  eTag: Option.none(),
  lastModified: Option.none(),
  location: Option.none(),
})

/** What the server under test holds, and which requests it is made to refuse or hold. */
interface RoutingServerConfig {
  /** Source files the server holds, listed by Choose files. */
  readonly sourceFiles?: readonly StoredSourceFile[]
  /** Every other resource it holds, as FHIR JSON. */
  readonly stored?: readonly unknown[]
  /** Whether a transaction holding the PUT to `url` is refused, whole, as HFS refuses it. No other write is refused. */
  readonly failWrite?: (write: { readonly url: string }) => boolean
  /** Whether every search by form answers 500. */
  readonly failSearches?: boolean
  /** Whether this search by form answers 500. */
  readonly failSearch?: (search: {
    readonly resourceType: string
    readonly form: URLSearchParams
  }) => boolean
  /** A transaction is answered once this settles. */
  readonly transactionsHeldUntil?: Promise<void>
}

/** Record the Bundle `POST`ed to the base an entry at a time, and answer it, or refuse the transaction `failWrite` rejects a write of. */
const answerBundle = (
  server: Server.Type,
  request: FhirRequest,
  { failWrite, transactionsHeldUntil }: RoutingServerConfig
): Effect.Effect<FhirResponse> =>
  Effect.gen(function* () {
    const { type, entry: entries } = decodeSubmittedBundle(jsonOf(request))
    if (type === 'transaction' && transactionsHeldUntil !== undefined) {
      yield* Effect.promise(() => transactionsHeldUntil)
    }
    submittedBundles.push(type)
    const refusedIndex =
      type === 'transaction'
        ? entries.findIndex(({ request: { url } }) => failWrite?.({ url: `/${url}` }) === true)
        : -1
    if (refusedIndex !== -1) {
      recorded.push({ method: 'POST', url: '/', body: bodyText(jsonOf(request)) })
      return refusal(400, `Transaction failed at entry ${refusedIndex}`)
    }
    for (const { request: entryRequest, resource } of entries) {
      recorded.push({
        method: entryRequest.method,
        url: `/${entryRequest.url}`,
        body: bodyText(resource),
      })
    }
    return yield* server.handle(request)
  })

/** Record the search `form` makes of `resourceType` as a `SEARCH`, its parameters in its url, and answer it, or fail it. */
const answerFormSearch = (
  server: Server.Type,
  request: FhirRequest,
  form: URLSearchParams,
  { failSearches, failSearch }: RoutingServerConfig
): Effect.Effect<FhirResponse> =>
  Effect.suspend(() => {
    recorded.push({ method: 'SEARCH', url: `/${request.target}?${form.toString()}`, body: '' })
    const [resourceType = ''] = request.target.split('/')
    return failSearches === true || failSearch?.({ resourceType, form }) === true
      ? Effect.succeed(refusal(500, 'The search failed'))
      : server.handle(request)
  })

/**
 * A runner over a server that holds `config`'s resources and records every
 * request: each entry of a Bundle as a request of its own, so `writes()` and
 * `reads()` see one per resource, and a search by form as a read.
 */
const routingServer = (config: RoutingServerConfig): RunSmart => {
  const server = Effect.runSync(
    Server.make({
      baseUrl: IN_PROCESS_BASE_URL,
      seedResources: decodeSeed([
        ...(config.sourceFiles ?? []).map(({ wire }) => wire),
        ...(config.stored ?? []),
      ]),
    })
  )
  const handle = (request: FhirRequest): Effect.Effect<FhirResponse> => {
    if (request.method === 'POST' && request.target === '') {
      return answerBundle(server, request, config)
    }
    const form = Option.filter(request.body, RequestBody.$is('Form'))
    if (Option.isSome(form)) {
      return answerFormSearch(server, request, form.value.parameters, config)
    }
    return Effect.suspend(() => {
      recorded.push({
        method: request.method,
        url: `/${request.target}`,
        body: bodyText(jsonOf(request)),
      })
      return server.handle(request)
    })
  }
  return inProcessSmartRuntime({ server: { ...server, handle }, launchPatientId: Option.none() })
    .runSmart
}

export {
  bundleTypes,
  clearRecorded,
  idFromUrl,
  isResourceWrite,
  metaSourceOf,
  reads,
  routingServer,
  writes,
  writtenResourceOf,
}
export type { RecordedRequest }
