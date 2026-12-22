import { HttpStatus } from '@wildflowerhealthio/fhir-r4/http'
import {
  Array as Arr,
  DateTime,
  Effect,
  Option,
  Order,
  Random,
  Record as Rec,
  Schema,
} from 'effect'

import {
  bodyOnlyResponse,
  type FhirRequest,
  type FhirResponse,
  RequestBody,
  urlUnderBase,
} from '../entities/fhir-exchange.ts'
import * as Interaction from '../entities/interaction.ts'
import * as Refusal from '../entities/refusal.ts'
import * as ResourceStore from '../entities/resource-store.ts'
import * as StoredResource from '../entities/stored-resource.ts'
import { interactionOfRequest } from './interaction-of-request.ts'
import { plannedTransaction } from './planned-transaction.ts'
import { search, searchsetOf } from './search.ts'

/**
 * Doing what an interaction asks of a store.
 *
 * @packageDocumentation
 */

/** What an interaction came to: its answer, and the store after it. */
interface Applied {
  readonly response: FhirResponse
  readonly store: ResourceStore.Type
  /** The one resource read or written, if the interaction was on one. */
  readonly resource: Option.Option<StoredResource.Type>
  readonly isWrite: boolean
}

/** What the entries of a batch came to so far: each one's answer as a Bundle entry, in order, and the store after the last. */
interface EntriesApplied {
  readonly answers: readonly unknown[]
  readonly store: ResourceStore.Type
}

/** How many hex digits an id the server names a created resource by has: 128 bits, as a UUID's. */
const NEW_ID_DIGITS = 32

/** A new id, from `Random`. */
const newId: Effect.Effect<StoredResource.Id> = Effect.map(
  Effect.replicateEffect(Random.nextIntBetween(0, 16), NEW_ID_DIGITS),
  (digits) => StoredResource.Id.make(digits.map((digit) => digit.toString(16)).join(''))
)

/** A new id no resource of `resourceType` in `store` has; a collision of 128 random bits is a broken `Random`. */
const unusedIdIn = (
  store: ResourceStore.Type,
  resourceType: string
): Effect.Effect<StoredResource.Id> =>
  Effect.filterOrDieMessage(
    newId,
    (id) => Option.isNone(ResourceStore.get(store, `${resourceType}/${id}`)),
    `A new ${resourceType} id from Random is already stored`
  )

/** `stored` as answered under `status`: its JSON, entity tag and last write's time, and `location` when one is named. */
const resourceResponse = (
  status: number,
  stored: StoredResource.Type,
  location: Option.Option<URL>
): FhirResponse => ({
  status,
  body: StoredResource.jsonOf(stored),
  eTag: Option.some(StoredResource.weakETagOf(stored)),
  lastModified: Option.some(stored.meta.lastUpdated),
  location,
})

/** What `written` is answered with: `201` with where the new resource lives, or `200`. */
const responseToWrite = (
  baseUrl: URL,
  { stored, wasCreated }: ResourceStore.Written
): FhirResponse =>
  wasCreated
    ? resourceResponse(
        201,
        stored,
        Option.some(urlUnderBase(baseUrl, StoredResource.versionedReferenceOf(stored)))
      )
    : resourceResponse(200, stored, Option.none())

/** `resource` written to `store` at the `Clock`'s time, and its answer. */
const appliedWrite = (
  baseUrl: URL,
  store: ResourceStore.Type,
  resource: StoredResource.IdentifiedResource
): Effect.Effect<Applied> =>
  Effect.map(DateTime.now, (writtenAt) => {
    const written = ResourceStore.written(store, resource, writtenAt)
    return {
      response: responseToWrite(baseUrl, written),
      store: written.store,
      resource: Option.some(written.stored),
      isWrite: true,
    }
  })

/** `response`, about no one resource and with nothing written to `store`. */
const appliedWithoutWrite = (store: ResourceStore.Type, response: FhirResponse): Applied => ({
  response,
  store,
  resource: Option.none(),
  isWrite: false,
})

/** Refused unless what is stored at `literalReference` is a version `expectedVersion` lets an update replace, when it names one. */
const requireExpectedVersion = (
  store: ResourceStore.Type,
  literalReference: StoredResource.LiteralReference,
  expectedVersion: Option.Option<Interaction.ExpectedVersion>
): Effect.Effect<void, Refusal.Type> => {
  const storedVersion = Option.map(
    ResourceStore.get(store, literalReference),
    ({ meta }) => meta.versionId
  )
  const isExpected = Interaction.ExpectedVersion.$match({
    AnyStored: () => Option.isSome(storedVersion),
    Exactly: ({ versionId }) => Option.contains(storedVersion, versionId),
  })
  return Option.match(expectedVersion, {
    onNone: () => Effect.void,
    onSome: (expected) =>
      isExpected(expected)
        ? Effect.void
        : Effect.fail(
            Refusal.VersionConflict({ literalReference, expected, stored: storedVersion })
          ),
  })
}

/** The Bundle a set of entries is answered in. */
type AnsweringBundleType = 'batch-response' | 'transaction-response'

/**
 * `applied` as an entry of a `type` Bundle: its status line, and its resource
 * or its outcome. A `location` is relative to the base, as HFS writes it: on
 * every write of a batch, and on a transaction's creates alone.
 */
const bundleEntryOf = (
  baseUrl: URL,
  type: AnsweringBundleType,
  { response, resource, isWrite }: Applied
): unknown => {
  const succeeded = HttpStatus.isSuccess(response.status)
  return {
    ...Rec.getSomes({
      fullUrl: Option.map(
        resource,
        (answered) => urlUnderBase(baseUrl, StoredResource.literalReferenceOf(answered)).href
      ),
    }),
    ...(succeeded ? { resource: response.body } : {}),
    response: {
      status: HttpStatus.lineOf(response.status),
      ...Rec.getSomes({
        location: resource.pipe(
          Option.filter(
            () => isWrite && (type === 'batch-response' || Option.isSome(response.location))
          ),
          Option.map(StoredResource.versionedReferenceOf)
        ),
        etag: response.eTag,
        lastModified: Option.map(response.lastModified, DateTime.formatIso),
      }),
      ...(succeeded ? {} : { outcome: response.body }),
    },
  }
}

/** The `type` Bundle of `entry`, answered with `store` as the store after it. */
const answeringBundle = (
  type: AnsweringBundleType,
  store: ResourceStore.Type,
  entry: readonly unknown[]
): Applied =>
  appliedWithoutWrite(store, bodyOnlyResponse(200, { resourceType: 'Bundle', type, entry }))

const decodeSubmittedResource = Schema.decodeUnknownOption(StoredResource.SubmittedResource)

/**
 * `request`, a Bundle's entry, with an update's address deciding the id: HFS
 * writes a Bundle's `PUT` at its url whatever id its resource has, where it
 * refuses one sent alone.
 */
const withIdFromAddress = (request: FhirRequest): FhirRequest =>
  request.method === 'PUT'
    ? {
        ...request,
        body: Option.map(
          request.body,
          RequestBody.$match({
            Form: (form): RequestBody => form,
            Json: ({ json }) =>
              RequestBody.Json({
                json: Option.match(decodeSubmittedResource(json), {
                  onNone: () => json,
                  onSome: ({ id: _id, ...resource }) => resource,
                }),
              }),
          })
        ),
      }
    : request

/**
 * `interaction` applied to `store`. A read and a search answer from it and
 * give it back unchanged; a create, an update and each write in a Bundle
 * stamp the resource with the `Clock`'s time, a create under an id from
 * `Random`.
 *
 * A batch never fails as a whole: each entry's refusal is that entry's
 * `response`. A transaction fails at its first refused entry, and the caller
 * keeps the store it passed in.
 */
const applyInteraction = (
  baseUrl: URL,
  store: ResourceStore.Type,
  interaction: Interaction.Type
): Effect.Effect<Applied, Refusal.Type> =>
  Interaction.match(interaction, {
    Read: ({ literalReference }) =>
      Option.match(ResourceStore.get(store, literalReference), {
        onNone: () => Effect.fail(Refusal.NotFound({ literalReference })),
        onSome: (stored) =>
          Effect.succeed({
            response: resourceResponse(200, stored, Option.none()),
            store,
            resource: Option.some(stored),
            isWrite: false,
          }),
      }),
    Create: ({ resource }) =>
      Effect.flatMap(unusedIdIn(store, resource.resourceType), (id) =>
        appliedWrite(baseUrl, store, { ...resource, id })
      ),
    Update: ({ resource, expectedVersion }) =>
      Effect.zipRight(
        requireExpectedVersion(store, StoredResource.literalReferenceOf(resource), expectedVersion),
        appliedWrite(baseUrl, store, resource)
      ),
    Search: ({ query }) =>
      Effect.succeed(
        appliedWithoutWrite(
          store,
          bodyOnlyResponse(200, searchsetOf(baseUrl, query, search(store, query)))
        )
      ),
    Batch: ({ entries }) => appliedBatch(baseUrl, store, entries),
    Transaction: ({ entries }) => appliedTransaction(baseUrl, store, entries),
  })

/** What `request` asks, applied to `store`: refused when it asks nothing the server has. */
const applyRequest = (
  baseUrl: URL,
  store: ResourceStore.Type,
  request: FhirRequest
): Effect.Effect<Applied, Refusal.Type> =>
  Effect.flatMap(interactionOfRequest(request), (interaction) =>
    applyInteraction(baseUrl, store, interaction)
  )

/** `entries` of a batch, each applied to the store the ones before it left, its refusal answered as its response. */
const appliedBatch = (
  baseUrl: URL,
  store: ResourceStore.Type,
  entries: readonly FhirRequest[]
): Effect.Effect<Applied> => {
  const withEntryApplied = (
    { answers, store: storeBefore }: EntriesApplied,
    entry: FhirRequest
  ): Effect.Effect<EntriesApplied> =>
    applyRequest(baseUrl, storeBefore, withIdFromAddress(entry)).pipe(
      Effect.catchAll((refusal) =>
        Effect.succeed(appliedWithoutWrite(storeBefore, Refusal.responseOf(refusal)))
      ),
      Effect.map((applied) => ({
        answers: [...answers, bundleEntryOf(baseUrl, 'batch-response', applied)],
        store: applied.store,
      }))
    )
  const noneApplied: EntriesApplied = { answers: [], store }
  return Effect.map(
    Effect.reduce(entries, noneApplied, withEntryApplied),
    ({ answers, store: storeAfter }) => answeringBundle('batch-response', storeAfter, answers)
  )
}

/** A transaction's entries, applied in the order `plannedTransaction` puts them in and answered in their own. */
const appliedTransaction = (
  baseUrl: URL,
  store: ResourceStore.Type,
  entries: readonly Interaction.TransactionEntry[]
): Effect.Effect<Applied, Refusal.Type> =>
  Effect.gen(function* () {
    const plannedEntries = yield* plannedTransaction(
      entries.map((entry) => ({ ...entry, request: withIdFromAddress(entry.request) })),
      (resourceType) => unusedIdIn(store, resourceType)
    )
    const [storeAfter, answers] = yield* Effect.reduce(
      plannedEntries,
      [store, []] as readonly [ResourceStore.Type, readonly (readonly [number, unknown])[]],
      ([storeBefore, answersBefore], { entryIndex, interaction }) =>
        applyInteraction(baseUrl, storeBefore, interaction).pipe(
          Effect.mapBoth({
            onFailure: (refusal) => Refusal.TransactionEntryRefused({ entryIndex, refusal }),
            onSuccess: (applied) =>
              [
                applied.store,
                [
                  ...answersBefore,
                  [entryIndex, bundleEntryOf(baseUrl, 'transaction-response', applied)] as const,
                ],
              ] as const,
          })
        )
    )
    return answeringBundle(
      'transaction-response',
      storeAfter,
      Arr.sortWith(answers, ([entryIndex]) => entryIndex, Order.number).map(([, answer]) => answer)
    )
  })

export { type Applied, applyInteraction, applyRequest }
