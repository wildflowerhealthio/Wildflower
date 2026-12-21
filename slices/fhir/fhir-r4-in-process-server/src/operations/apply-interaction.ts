import { HttpStatus } from '@wildflowerhealthio/fhir-r4/clients'
import { DateTime, Effect, Option, Random, Record as Rec } from 'effect'

import {
  bodyOnlyResponse,
  type FhirRequest,
  type FhirResponse,
  urlUnderBase,
} from '../entities/fhir-exchange.ts'
import * as Interaction from '../entities/interaction.ts'
import * as Refusal from '../entities/refusal.ts'
import * as ResourceStore from '../entities/resource-store.ts'
import * as StoredResource from '../entities/stored-resource.ts'
import { interactionOfRequest } from './interaction-of-request.ts'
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
}

/** What the entries of a Bundle came to so far: each one's answer, in order, and the store after the last. */
interface EntriesApplied {
  readonly responses: readonly FhirResponse[]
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
        Option.some(
          urlUnderBase(
            baseUrl,
            `${StoredResource.literalReferenceOf(stored)}/_history/${stored.meta.versionId}`
          )
        )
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
    return { response: responseToWrite(baseUrl, written), store: written.store }
  })

/** Refused unless what is stored at `literalReference` is at the version `expectedVersion` names, when it names one. */
const requireExpectedVersion = (
  store: ResourceStore.Type,
  literalReference: StoredResource.LiteralReference,
  expectedVersion: Option.Option<StoredResource.VersionId>
): Effect.Effect<void, Refusal.Type> => {
  const storedVersion = Option.map(
    ResourceStore.get(store, literalReference),
    ({ meta }) => meta.versionId
  )
  return Option.match(expectedVersion, {
    onNone: () => Effect.void,
    onSome: (expected) =>
      Option.contains(storedVersion, expected)
        ? Effect.void
        : Effect.fail(
            Refusal.VersionConflict({ literalReference, expected, stored: storedVersion })
          ),
  })
}

/** `response` as a Bundle entry answering the request it was for: its status line, and its resource or its outcome. */
const bundleEntryOf = (response: FhirResponse): unknown => {
  const succeeded = HttpStatus.isSuccess(response.status)
  return {
    ...(succeeded ? { resource: response.body } : {}),
    response: {
      status: HttpStatus.lineOf(response.status),
      ...Rec.getSomes({
        location: Option.map(response.location, (location) => location.href),
        etag: response.eTag,
        lastModified: Option.map(response.lastModified, DateTime.formatIso),
      }),
      ...(succeeded ? {} : { outcome: response.body }),
    },
  }
}

/** The `type` Bundle answering a batch or a transaction with `responses`, one entry each, in order. */
const bundleResponse = (
  type: 'batch-response' | 'transaction-response',
  { responses, store }: EntriesApplied
): Applied => ({
  response: bodyOnlyResponse(200, {
    resourceType: 'Bundle',
    type,
    entry: responses.map(bundleEntryOf),
  }),
  store,
})

/** A Bundle's entries before any is applied to `store`. */
const noEntryApplied = (store: ResourceStore.Type): EntriesApplied => ({ responses: [], store })

/**
 * `interaction` applied to `store`. A read and a search answer from it and
 * give it back unchanged; a create, an update and each write in a Bundle
 * stamp the resource with the `Clock`'s time, a create under an id from
 * `Random`.
 *
 * A batch never fails as a whole: each entry's refusal is that entry's
 * `response`. A transaction fails with `TransactionEntryRefused` at its first
 * refused entry, and the caller keeps the store it passed in.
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
          Effect.succeed({ response: resourceResponse(200, stored, Option.none()), store }),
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
      Effect.succeed({
        response: bodyOnlyResponse(200, searchsetOf(baseUrl, query, search(store, query))),
        store,
      }),
    Batch: ({ entries }) =>
      Effect.map(
        Effect.reduce(entries, noEntryApplied(store), (applied, entry) =>
          withBatchEntryApplied(baseUrl, applied, entry)
        ),
        (applied) => bundleResponse('batch-response', applied)
      ),
    Transaction: ({ entries }) =>
      Effect.map(
        Effect.reduce(entries, noEntryApplied(store), (applied, entry, entryIndex) =>
          withTransactionEntryApplied(baseUrl, applied, entry, entryIndex)
        ),
        (applied) => bundleResponse('transaction-response', applied)
      ),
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

/** `applied` with a batch's next `entry` applied, its refusal answered as its response. */
const withBatchEntryApplied = (
  baseUrl: URL,
  { responses, store }: EntriesApplied,
  entry: FhirRequest
): Effect.Effect<EntriesApplied> =>
  applyRequest(baseUrl, store, entry).pipe(
    Effect.catchAll((refusal) => Effect.succeed({ response: Refusal.responseOf(refusal), store })),
    Effect.map((entryApplied) => ({
      responses: [...responses, entryApplied.response],
      store: entryApplied.store,
    }))
  )

/** `applied` with a transaction's next `entry` applied; its refusal refuses the transaction. */
const withTransactionEntryApplied = (
  baseUrl: URL,
  { responses, store }: EntriesApplied,
  entry: FhirRequest,
  entryIndex: number
): Effect.Effect<EntriesApplied, Refusal.Type> =>
  applyRequest(baseUrl, store, entry).pipe(
    Effect.mapError((refusal) => Refusal.TransactionEntryRefused({ entryIndex, refusal })),
    Effect.map((entryApplied) => ({
      responses: [...responses, entryApplied.response],
      store: entryApplied.store,
    }))
  )

export { type Applied, applyInteraction, applyRequest }
