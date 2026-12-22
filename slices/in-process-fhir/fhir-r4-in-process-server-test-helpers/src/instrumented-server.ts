import {
  type FhirRequest,
  type FhirResponse,
  RequestBody,
  type Server,
  StoredResource,
  SubmittedBundle,
} from '@wildflowerhealthio/fhir-r4-in-process-server'
import { HttpStatus } from '@wildflowerhealthio/fhir-r4/http'
import { Array as Arr, Effect, Option, Record as Rec, Ref, Schema } from 'effect'

/**
 * An in-process server a test or a development-only page can watch and make
 * misbehave: it logs every request, refuses the ones it is told to, holds
 * others until released, and says what was written. Everything else is
 * answered by the server it wraps.
 *
 * @packageDocumentation
 */

/** One request sent to the server, and its answer once it has one. */
interface LoggedRequest {
  /** A Bundle is one request, whose entries `SubmittedBundle.entryRequestsOf` reads. */
  readonly request: FhirRequest
  /** `None` while the request is held or being answered, and for good when it never got an answer: its sender gave up on it, say. */
  readonly response: Option.Option<FhirResponse>
}

/** What a request told to be refused is answered with. */
interface RefusalAnswer {
  readonly status: number
  /** Why, as the `OperationOutcome` says it, or `None` to give no reason. */
  readonly diagnostics: Option.Option<string>
}

interface Instruments {
  /**
   * How to refuse `request`, or `None` to let the wrapped server answer it.
   *
   * @remarks
   * Asked once, in order, about each request sent alone and each entry of a
   * Bundle rather than the Bundle. A Bundle inside another, or one the server
   * would refuse as malformed, is asked about as one request. A refused entry of a batch fails
   * alone. The first refused entry of a transaction refuses it whole, and
   * the entries after it are not asked about.
   */
  readonly refusalOf?: (request: FhirRequest) => Option.Option<RefusalAnswer>
  /**
   * What `request` waits for before it is refused or answered. Asked about
   * each request as sent, so about a Bundle rather than its entries. Other
   * requests are answered meanwhile.
   */
  readonly holdUntil?: (request: FhirRequest) => Effect.Effect<void>
}

interface InstrumentedServer extends Server.Type {
  /** Every request sent so far, refused and held ones included, in the order they arrived. */
  readonly loggedRequests: Effect.Effect<readonly LoggedRequest[]>
  /** Every resource written since the server was wrapped, as it is stored now. */
  readonly writtenResources: Effect.Effect<readonly StoredResource.Type[]>
}

/** An `OperationOutcome` of one `error` issue, under `status`. */
const outcomeResponse = ({ status, diagnostics }: RefusalAnswer): FhirResponse => ({
  status,
  body: {
    resourceType: 'OperationOutcome',
    issue: [{ severity: 'error', code: 'processing', ...Rec.getSomes({ diagnostics }) }],
  },
  eTag: Option.none(),
  lastModified: Option.none(),
  location: Option.none(),
})

/** The answer to a transaction refused for its entry at `entryIndex`, worded as HFS words it. */
const refusedTransactionResponse = (
  entryIndex: number,
  { status, diagnostics }: RefusalAnswer
): FhirResponse =>
  outcomeResponse({
    status,
    diagnostics: Option.some(
      [`Transaction failed at entry ${entryIndex}`, ...Option.toArray(diagnostics)].join(': ')
    ),
  })

/** A batch's answer to an entry refused with `refusal`. */
const refusedBatchEntry = (refusal: RefusalAnswer): unknown => ({
  response: {
    status: HttpStatus.lineOf(refusal.status),
    outcome: outcomeResponse(refusal).body,
  },
})

const decodeOneEntryBundle = Schema.decodeUnknownSync(
  Schema.Struct({ entry: Schema.Tuple(Schema.Unknown) })
)

/** `server`'s answer to `entry` of a batch, sent as a batch of its own. */
const answeredBatchEntry = (
  server: Server.Type,
  entry: SubmittedBundle.Type['entry'][number]
): Effect.Effect<unknown> =>
  Effect.map(
    server.handle({
      method: 'POST',
      target: '',
      ifMatch: Option.none(),
      body: Option.some(
        RequestBody.Json({ json: { resourceType: 'Bundle', type: 'batch', entry: [entry] } })
      ),
    }),
    ({ body }) => decodeOneEntryBundle(body).entry[0]
  )

type RefusalOf = NonNullable<Instruments['refusalOf']>

/** `request`, a batch, answered an entry at a time where `refusalOf` refuses one, and by `server` whole where it refuses none. */
const answerBatch = (
  server: Server.Type,
  refusalOf: RefusalOf,
  request: FhirRequest,
  batch: SubmittedBundle.Type
): Effect.Effect<FhirResponse> => {
  const refusals = SubmittedBundle.entryRequestsOf(batch).map(refusalOf)
  if (!refusals.some(Option.isSome)) return server.handle(request)
  return Effect.map(
    Effect.forEach(Arr.zip(batch.entry, refusals), ([entry, refusal]) =>
      Option.match(refusal, {
        onNone: () => answeredBatchEntry(server, entry),
        onSome: (refusalAnswer) => Effect.succeed(refusedBatchEntry(refusalAnswer)),
      })
    ),
    (entry) => ({
      status: 200,
      body: { resourceType: 'Bundle', type: 'batch-response', entry },
      eTag: Option.none(),
      lastModified: Option.none(),
      location: Option.none(),
    })
  )
}

/** `request`, a transaction, refused whole at the first entry `refusalOf` refuses, or answered by `server`. */
const answerTransaction = (
  server: Server.Type,
  refusalOf: RefusalOf,
  request: FhirRequest,
  transaction: SubmittedBundle.Type
): Effect.Effect<FhirResponse> =>
  Arr.findFirst(SubmittedBundle.entryRequestsOf(transaction), (entryRequest, entryIndex) =>
    Option.map(refusalOf(entryRequest), (refusal) =>
      refusedTransactionResponse(entryIndex, refusal)
    )
  ).pipe(
    Option.match({
      onNone: () => server.handle(request),
      onSome: (response) => Effect.succeed(response),
    })
  )

/** `request`, sent alone, refused as `refusalOf` says or answered by `server`. */
const answerLoneRequest = (
  server: Server.Type,
  refusalOf: RefusalOf,
  request: FhirRequest
): Effect.Effect<FhirResponse> =>
  Option.match(refusalOf(request), {
    onNone: () => server.handle(request),
    onSome: (refusal) => Effect.succeed(outcomeResponse(refusal)),
  })

const answer = (
  server: Server.Type,
  refusalOf: RefusalOf,
  request: FhirRequest
): Effect.Effect<FhirResponse> =>
  Option.match(SubmittedBundle.ofRequest(request), {
    onNone: () => answerLoneRequest(server, refusalOf, request),
    onSome: (bundle) =>
      bundle.type === 'batch'
        ? answerBatch(server, refusalOf, request, bundle)
        : answerTransaction(server, refusalOf, request, bundle),
  })

/** One stored version of a resource: `Patient/p-1/_history/2`. */
const versionedReferenceOf = (resource: StoredResource.Type): string =>
  `${StoredResource.literalReferenceOf(resource)}/_history/${resource.meta.versionId}`

/**
 * `server`, watched, and refusing and holding what `refusalOf` and
 * `holdUntil` say; with neither, every request is answered as `server`
 * answers it. A request sent to `server` itself is not logged.
 */
const make = (
  server: Server.Type,
  { refusalOf = Option.none, holdUntil = () => Effect.void }: Instruments = {}
): Effect.Effect<InstrumentedServer> =>
  Effect.gen(function* () {
    const log = yield* Ref.make<readonly LoggedRequest[]>([])
    const versionsAtStart = new Set((yield* server.storedResources).map(versionedReferenceOf))
    return {
      baseUrl: server.baseUrl,
      handle: (request) =>
        Effect.gen(function* () {
          const logIndex = yield* Ref.modify(log, (logged) => [
            logged.length,
            [...logged, { request, response: Option.none() }],
          ])
          yield* holdUntil(request)
          const response = yield* answer(server, refusalOf, request)
          yield* Ref.update(
            log,
            Arr.replace(logIndex, { request, response: Option.some(response) })
          )
          return response
        }),
      storedResources: server.storedResources,
      loggedRequests: Ref.get(log),
      writtenResources: Effect.map(server.storedResources, (stored) =>
        stored.filter((resource) => !versionsAtStart.has(versionedReferenceOf(resource)))
      ),
    }
  })

export {
  type InstrumentedServer as Type,
  type Instruments,
  type LoggedRequest,
  make,
  type RefusalAnswer,
}
