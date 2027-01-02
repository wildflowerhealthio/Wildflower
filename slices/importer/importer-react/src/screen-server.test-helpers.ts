/**
 * The FHIR server the screen tests drive the importer over:
 * `fhir-r4-in-process-server`, instrumented by its test helpers to log every
 * request and to refuse a write, fail a search or hold a transaction, and the
 * importer's own views of that log.
 *
 * @remarks
 * The views read every server made since {@link clearRecorded}, which each
 * test calls first; each test file loads its own copy of the module.
 *
 * @packageDocumentation
 */
import {
  type FhirRequest,
  type FhirResponse,
  RequestBody,
  Server,
  StoredResource,
  SubmittedBundle,
} from '@wildflowerhealthio/fhir-r4-in-process-server'
import { InstrumentedServer } from '@wildflowerhealthio/fhir-r4-in-process-server-test-helpers'
import type { RunSmart } from '@wildflowerhealthio/fhir-r4-react/smart'
import {
  IN_PROCESS_BASE_URL,
  inProcessSmartRuntime,
} from '@wildflowerhealthio/fhir-r4-react/smart/in-process'
import { HttpStatus } from '@wildflowerhealthio/fhir-r4/http'
import { Array as Arr, Effect, Option, Schema } from 'effect'

import type { StoredSourceFile } from './screen-fixtures.ts'

/** Every server made since {@link clearRecorded}, in order. */
const servers: InstrumentedServer.Type[] = []

/** Forget every server made so far, and what each was sent. */
const clearRecorded = (): void => {
  servers.length = 0
}

/** Every request the servers were sent, each server's in the order they arrived. */
const loggedRequests = (): readonly InstrumentedServer.LoggedRequest[] =>
  servers.flatMap((server) => Effect.runSync(server.loggedRequests))

/** The `type` of every Bundle submitted so far, held ones included, in order: `batch` for a read, `transaction` for a write. */
const bundleTypes = (): readonly string[] =>
  Arr.filterMap(loggedRequests(), ({ request }) =>
    Option.map(SubmittedBundle.ofRequest(request), ({ type }) => type)
  )

/** One request the server was sent, or one entry of a Bundle it was sent: method, url, and body as JSON text. */
interface RecordedRequest {
  readonly method: string
  readonly url: string
  readonly body: string
}

/** The JSON body `request` carries, if it carries one. */
const jsonOf = (request: FhirRequest): Option.Option<unknown> =>
  request.body.pipe(
    Option.filter(RequestBody.$is('Json')),
    Option.map(({ json }) => json)
  )

/** `request` as the views read one: a search by form as a `SEARCH`, its parameters in its url. */
const recordedRequestOf = (request: FhirRequest): RecordedRequest =>
  Option.match(Option.filter(request.body, RequestBody.$is('Form')), {
    onNone: () => ({
      method: request.method,
      url: `/${request.target}`,
      body: Option.match(jsonOf(request), {
        onNone: () => '',
        onSome: (json) => JSON.stringify(json),
      }),
    }),
    onSome: ({ parameters }) => ({
      method: 'SEARCH',
      url: `/${request.target}?${parameters.toString()}`,
      body: '',
    }),
  })

/**
 * The requests a logged one made: a Bundle's entries once the server has
 * carried it out, none while it is unanswered, or the Bundle itself when it
 * was refused whole.
 */
const requestsMadeBy = ({
  request,
  response,
}: InstrumentedServer.LoggedRequest): readonly FhirRequest[] =>
  Option.match(SubmittedBundle.ofRequest(request), {
    onNone: () => [request],
    onSome: (bundle) =>
      Option.match(response, {
        onNone: () => [],
        onSome: ({ status }) =>
          HttpStatus.isSuccess(status) ? SubmittedBundle.entryRequestsOf(bundle) : [request],
      }),
  })

/** Every request made so far, each entry of a Bundle as a request of its own. */
const recorded = (): readonly RecordedRequest[] =>
  loggedRequests().flatMap(requestsMadeBy).map(recordedRequestOf)

/** The write requests recorded so far, in order. */
const writes = (): readonly RecordedRequest[] =>
  recorded().filter((request) => request.method === 'PUT' || request.method === 'POST')

/** Whether a write is a FHIR resource write (a Patient or Observation), not the source file. */
const isResourceWrite = (write: RecordedRequest): boolean =>
  write.url.includes('/Patient/') || write.url.includes('/Observation/')

/**
 * The read requests recorded so far, each as `read <Type>` or
 * `search <Type>?<sorted parameter names>`.
 */
const reads = (): readonly string[] =>
  recorded()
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
    Schema.Array(
      Schema.Struct({
        family: Schema.optional(Schema.String),
        text: Schema.optional(Schema.String),
      })
    ),
    { default: () => [] }
  ),
})
const writtenResourceOf = Schema.decodeUnknownSync(WrittenResource)

const decodeSeed = Schema.decodeUnknownSync(Schema.Array(StoredResource.IdentifiedResource))

/** What the server under test holds, and which requests it is made to refuse or hold. */
interface RoutingServerConfig {
  /** Source files the server holds, listed by Choose files. */
  readonly sourceFiles?: readonly StoredSourceFile[]
  /** Every other resource it holds, as FHIR JSON. */
  readonly stored?: readonly unknown[]
  /** Whether the write to `url` is refused: alone, or in a batch, by itself; in a transaction, with the whole of it, as HFS refuses one. */
  readonly failWrite?: (write: { readonly url: string }) => boolean
  /** Whether every search by form answers 500. */
  readonly failSearches?: boolean
  /** Whether this search by form answers 500. */
  readonly failSearch?: (search: {
    readonly resourceType: string
    readonly form: URLSearchParams
  }) => boolean
  /** Whether its `next` links name pages some other way than `_cursor`, as SmartHealthIT's do. */
  readonly namesPagesWithoutCursors?: boolean
  /** A transaction is answered once this settles. */
  readonly transactionsHeldUntil?: Promise<void>
}

/** How `config` refuses `request`: a write `failWrite` picks, or a search by form it fails. */
const refusalOf = (
  { failWrite, failSearches, failSearch }: RoutingServerConfig,
  request: FhirRequest
): Option.Option<InstrumentedServer.RefusalAnswer> => {
  const [resourceType = ''] = request.target.split('/')
  return Option.flatMap(
    request.body,
    RequestBody.$match({
      Json: () =>
        failWrite?.({ url: `/${request.target}` }) === true
          ? Option.some({ status: 400, diagnostics: Option.none() })
          : Option.none(),
      Form: ({ parameters: form }) =>
        failSearches === true || failSearch?.({ resourceType, form }) === true
          ? Option.some({ status: 500, diagnostics: Option.some('The search failed') })
          : Option.none(),
    })
  )
}

const isTransaction = (request: FhirRequest): boolean =>
  Option.exists(SubmittedBundle.ofRequest(request), ({ type }) => type === 'transaction')

/** `response` with every `_cursor` in it under a name the typed client doesn't know. */
const withoutCursors = (response: FhirResponse): FhirResponse => ({
  ...response,
  body: JSON.parse(JSON.stringify(response.body).replaceAll('_cursor=', '_getpagesoffset=')),
})

/** A runner over a server that holds `config`'s resources, and refuses and holds what it says. */
const routingServer = (config: RoutingServerConfig): RunSmart => {
  const {
    sourceFiles = [],
    stored = [],
    namesPagesWithoutCursors = false,
    transactionsHeldUntil = Promise.resolve(),
  } = config
  const server = Server.make({
    baseUrl: IN_PROCESS_BASE_URL,
    seedResources: decodeSeed([...sourceFiles.map(({ wire }) => wire), ...stored]),
  }).pipe(
    Effect.flatMap((plainServer) =>
      InstrumentedServer.make(plainServer, {
        refusalOf: (request) => refusalOf(config, request),
        holdUntil: (request) =>
          isTransaction(request) ? Effect.promise(() => transactionsHeldUntil) : Effect.void,
      })
    ),
    Effect.runSync
  )
  servers.push(server)
  return inProcessSmartRuntime({
    server: namesPagesWithoutCursors
      ? {
          ...server,
          handle: (request) => Effect.map(server.handle(request), withoutCursors),
        }
      : server,
    launchPatientId: Option.none(),
  }).runSmart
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
