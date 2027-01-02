import { HttpStatus } from '@wildflowerhealthio/fhir-r4/http'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Array as Arr, DateTime, Effect, FastCheck as fc, Option, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import {
  type FhirRequest,
  type FhirResponse,
  RequestBody,
  type Server,
  StoredResource,
} from '../index.ts'
import {
  BASE_URL,
  bundleOf,
  bundleRequest,
  getRequest,
  identified,
  issueCodeOf,
  issueOf,
  postRequest,
  putRequest,
  runOnServer,
  submittedEntryOf,
} from '../server.test-helpers.ts'

const IDS = ['a', 'b', 'c'] as const

/** What every server in these tests starts with. */
const SEEDS = [
  identified({ resourceType: 'Patient', id: 'a', gender: 'female' }),
  identified({ resourceType: 'Observation', id: 'a', status: 'final' }),
]

/** A request a Bundle entry can make that the server carries out: a write, a read of a seed, a search. */
const appliedRequestArbitrary: fc.Arbitrary<FhirRequest> = fc.oneof(
  fc
    .record({
      resourceType: fc.constantFrom('Patient', 'Observation'),
      id: fc.constantFrom(...IDS),
      status: fc.constantFrom('final', 'amended'),
    })
    .map((fields) => putRequest(identified(fields))),
  fc
    .constantFrom('final', 'amended')
    .map((status) => postRequest({ resourceType: 'Observation', status })),
  fc.constantFrom('Patient/a', 'Observation/a').map(getRequest),
  fc.constantFrom('Observation?status=final', 'Patient?_id=a,b&_count=1').map(getRequest)
)

/** What a transaction is answered when `request`, which the server refuses whatever it holds, is one of its entries. */
interface RefusedEntry {
  readonly request: FhirRequest
  readonly status: number
  readonly code: string
  /** What the issue's text starts with, naming the entry at `entryIndex`. */
  readonly textStart: (entryIndex: number) => string
}

const refusedAsApplied = {
  status: 400,
  code: 'processing',
  textStart: (entryIndex: number) => `Transaction failed at entry ${entryIndex}: `,
}
const refusedAsRead = {
  code: 'not-supported',
  textStart: (entryIndex: number) => `Entry ${entryIndex}: `,
}

const refusedEntryArbitrary: fc.Arbitrary<RefusedEntry> = fc.constantFrom(
  {
    ...refusedAsApplied,
    request: putRequest(
      identified({ resourceType: 'Patient', id: 'missing' }),
      Option.some('W/"9"')
    ),
  },
  { ...refusedAsApplied, request: getRequest('Patient/missing') },
  { ...refusedAsRead, status: 400, request: getRequest('Observation?nickname=x') },
  { ...refusedAsRead, status: 405, request: { ...getRequest('Patient/a'), method: 'DELETE' } },
  {
    ...refusedAsRead,
    status: 400,
    code: 'required',
    request: {
      ...putRequest(identified({ resourceType: 'Patient', id: 'a' })),
      body: Option.some(RequestBody.Json({ json: { resourceType: 'Patient' } })),
    },
  },
  {
    ...refusedAsRead,
    status: 400,
    code: 'invalid',
    request: {
      ...putRequest(identified({ resourceType: 'Patient', id: 'b' })),
      target: 'Patient/a',
    },
  }
)

/** Requests the server carries out, no two of them updates of one resource. */
const appliedOnceRequestsArbitrary: fc.Arbitrary<readonly FhirRequest[]> = fc
  .array(appliedRequestArbitrary, { maxLength: 8 })
  .map((requests) =>
    requests.filter(
      ({ method, target }, index) =>
        method !== 'PUT' ||
        requests.findIndex((other) => other.method === 'PUT' && other.target === target) === index
    )
  )

/** The methods of a transaction's entries, in the order it applies them. */
const TRANSACTION_ORDER = ['POST', 'PUT', 'GET']

/** A batch-response or transaction-response entry, as far as a client reads it. */
const ResponseBundle = Schema.Struct({
  type: Schema.String,
  entry: Schema.Array(
    Schema.Struct({
      fullUrl: Schema.optional(Schema.String),
      resource: Schema.optional(Schema.Unknown),
      response: Schema.Struct({
        status: Schema.String,
        etag: Schema.optional(Schema.String),
        location: Schema.optional(Schema.String),
        lastModified: Schema.optional(Schema.String),
        outcome: Schema.optional(Schema.Unknown),
      }),
    })
  ),
})

type ResponseEntry = (typeof ResponseBundle.Type)['entry'][number]

const decodeStoredResource = Schema.decodeUnknownOption(StoredResource.Schema)

/** `response`, which `request` sent alone is answered with, as the entry a batch answers it with. */
const asBatchEntry = (request: FhirRequest, response: FhirResponse): ResponseEntry => {
  const succeeded = HttpStatus.isSuccess(response.status)
  // Only a read and a write are answered with an entity tag, and with one resource.
  const resource = Option.zipRight(response.eTag, decodeStoredResource(response.body))
  return {
    ...Option.match(resource, {
      onNone: () => ({}),
      onSome: ({ resourceType, id }) => ({ fullUrl: `${BASE_URL.href}/${resourceType}/${id}` }),
    }),
    ...(succeeded ? { resource: response.body } : {}),
    response: {
      status: HttpStatus.lineOf(response.status),
      ...Option.match(response.eTag, { onNone: () => ({}), onSome: (etag) => ({ etag }) }),
      ...Option.match(
        Option.filter(resource, () => request.method !== 'GET'),
        {
          onNone: () => ({}),
          onSome: ({ resourceType, id, meta }) => ({
            location: `${resourceType}/${id}/_history/${meta.versionId}`,
          }),
        }
      ),
      ...Option.match(response.lastModified, {
        onNone: () => ({}),
        onSome: (lastModified) => ({ lastModified: DateTime.formatIso(lastModified) }),
      }),
      ...(succeeded ? {} : { outcome: response.body }),
    },
  }
}

/** A batch's `entry` as a transaction answers it: only a create has a location. */
const asTransactionEntry = (entry: ResponseEntry): ResponseEntry => {
  if (entry.response.status === HttpStatus.lineOf(201)) return entry
  const { location: _location, ...response } = entry.response
  return { ...entry, response }
}

/** Every resource `server` holds, as JSON, in address order. */
const storedJson = (server: Server.Type): Effect.Effect<readonly StoredResource.Json[]> =>
  Effect.map(server.storedResources, (stored) =>
    stored
      .toSorted((left, right) =>
        StoredResource.literalReferenceOf(left).localeCompare(
          StoredResource.literalReferenceOf(right)
        )
      )
      .map(StoredResource.jsonOf)
  )

const decodeResponseBundle = Schema.decodeUnknownSync(ResponseBundle)

describe('applyInteraction', () => {
  it("answers each batch entry as the entry's request is answered on its own, in order", () => {
    return fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.oneof(
            appliedRequestArbitrary,
            refusedEntryArbitrary.map(({ request }) => request)
          ),
          { maxLength: 8 }
        ),
        fc.integer(),
        async (requests, seed) => {
          // Act
          const inBatch = await runOnServer(
            SEEDS,
            (server) =>
              Effect.all({
                answer: server.handle(bundleRequest('batch', requests.map(submittedEntryOf))),
                stored: storedJson(server),
              }),
            seed
          )
          const oneByOne = await runOnServer(
            SEEDS,
            (server) =>
              Effect.all({
                answers: Effect.forEach(requests, server.handle),
                stored: storedJson(server),
              }),
            seed
          )

          // Assert
          expect({
            status: inBatch.answer.status,
            bundle: decodeResponseBundle(inBatch.answer.body),
            stored: inBatch.stored,
          }).toEqual({
            status: 200,
            bundle: {
              type: 'batch-response',
              entry: Arr.zipWith(requests, oneByOne.answers, asBatchEntry),
            },
            stored: oneByOne.stored,
          })
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('applies a transaction as a batch of its creates, then its updates, then its reads, answered in its own order', () => {
    return fc.assert(
      fc.asyncProperty(appliedOnceRequestsArbitrary, fc.integer(), async (requests, seed) => {
        // Act
        const inTransaction = await runOnServer(
          SEEDS,
          (server) =>
            Effect.all({
              answer: server.handle(bundleRequest('transaction', requests.map(submittedEntryOf))),
              stored: storedJson(server),
            }),
          seed
        )
        const inApplicationOrder = TRANSACTION_ORDER.flatMap((method) =>
          requests.filter((request) => request.method === method)
        )
        const inBatch = await runOnServer(
          SEEDS,
          (server) =>
            Effect.all({
              answer: server.handle(
                bundleRequest('batch', inApplicationOrder.map(submittedEntryOf))
              ),
              stored: storedJson(server),
            }),
          seed
        )

        // Assert
        const batchEntries = decodeResponseBundle(inBatch.answer.body).entry
        const batchEntryOf = new Map(Arr.zip(inApplicationOrder, batchEntries))
        expect({
          status: inTransaction.answer.status,
          entries: decodeResponseBundle(inTransaction.answer.body).entry,
          stored: inTransaction.stored,
        }).toEqual({
          status: 200,
          entries: requests.flatMap((request) => {
            const entry = batchEntryOf.get(request)
            return entry === undefined ? [] : [asTransactionEntry(entry)]
          }),
          stored: inBatch.stored,
        })
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('refuses a transaction with a refused entry whole, leaving the store exactly as it was', () => {
    return fc.assert(
      fc.asyncProperty(
        appliedOnceRequestsArbitrary,
        refusedEntryArbitrary,
        fc.nat(),
        async (requests, refused, position) => {
          // Act
          const refusedIndex = position % (requests.length + 1)
          const entries = requests.toSpliced(refusedIndex, 0, refused.request)
          const { before, answer, after } = await runOnServer(SEEDS, (server) =>
            Effect.all({
              before: storedJson(server),
              answer: server.handle(bundleRequest('transaction', entries.map(submittedEntryOf))),
              after: storedJson(server),
            })
          )

          // Assert — what the text says past the entry's index is the
          // server's own wording.
          const { code, text } = issueOf(answer)
          expect({
            status: answer.status,
            code,
            namesEntry: text?.startsWith(refused.textStart(refusedIndex)),
            after,
          }).toEqual({
            status: refused.status,
            code: refused.code,
            namesEntry: true,
            after: before,
          })
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it("answers a transaction of PUTs as persistTransactionBundle reads it: each entry's status, tag, time and new location", async () => {
    // Act
    const answer = await runOnServer(SEEDS, (server) =>
      server.handle(
        bundleRequest('transaction', [
          {
            request: { method: 'PUT', url: 'Patient/a' },
            resource: { resourceType: 'Patient', id: 'a' },
          },
          {
            request: { method: 'PUT', url: 'Patient/new' },
            resource: { resourceType: 'Patient', id: 'new' },
          },
        ])
      )
    )

    // Assert
    expect({
      status: answer.status,
      bundle: decodeResponseBundle(answer.body),
      decodesAsBundle: bundleOf(answer).type,
    }).toEqual({
      status: 200,
      bundle: {
        type: 'transaction-response',
        entry: [
          {
            fullUrl: `${BASE_URL.href}/Patient/a`,
            resource: {
              resourceType: 'Patient',
              id: 'a',
              meta: { versionId: '2', lastUpdated: '1970-01-01T00:00:00.000Z' },
            },
            response: { status: '200 OK', etag: 'W/"2"', lastModified: '1970-01-01T00:00:00.000Z' },
          },
          {
            fullUrl: `${BASE_URL.href}/Patient/new`,
            resource: {
              resourceType: 'Patient',
              id: 'new',
              meta: { versionId: '1', lastUpdated: '1970-01-01T00:00:00.000Z' },
            },
            response: {
              status: '201 Created',
              etag: 'W/"1"',
              location: 'Patient/new/_history/1',
              lastModified: '1970-01-01T00:00:00.000Z',
            },
          },
        ],
      },
      decodesAsBundle: 'transaction-response',
    })
  })

  it('answers a batch of reads as readInBatch reads it: the resource, or a 404 with its outcome', async () => {
    // Act
    const answer = await runOnServer(SEEDS, (server) =>
      server.handle(
        bundleRequest('batch', [
          { request: { method: 'GET', url: 'Patient/a' } },
          { request: { method: 'GET', url: 'Patient/missing' } },
        ])
      )
    )

    // Assert
    expect(
      bundleOf(answer).entry.map(({ resource, response }) => ({
        resourceType: Schema.decodeUnknownSync(Schema.Struct({ resourceType: Schema.String }))(
          resource ?? response?.outcome
        ).resourceType,
        status: response?.status,
        issues: response?.outcome?.issue.map(({ code }) => code) ?? [],
      }))
    ).toEqual([
      { resourceType: 'Patient', status: '200 OK', issues: [] },
      { resourceType: 'OperationOutcome', status: '404 Not Found', issues: ['not-found'] },
    ])
  })

  it('answers a batch of searches with a searchset per entry, its next link saying it was cut off', async () => {
    // Act
    const answer = await runOnServer(
      [
        identified({
          resourceType: 'Patient',
          id: 'one',
          identifier: [{ system: 'urn:mrn', value: '1' }],
        }),
        identified({
          resourceType: 'Patient',
          id: 'two',
          identifier: [{ system: 'urn:mrn', value: '1' }],
        }),
      ],
      (server) =>
        server.handle(
          bundleRequest('batch', [
            { request: { method: 'GET', url: 'Patient?identifier=urn%3Amrn%7C1&_count=1' } },
            { request: { method: 'GET', url: 'Patient?identifier=urn%3Amrn%7C2&_count=1' } },
          ])
        )
    )

    // Assert
    expect(
      bundleOf(answer).entry.map(({ resource, response }) => {
        const searchset = Schema.decodeUnknownSync(
          Schema.Struct({
            type: Schema.String,
            link: Schema.Array(Schema.Struct({ relation: Schema.String })),
            entry: Schema.Array(Schema.Unknown),
          })
        )(resource)
        return {
          status: response?.status,
          type: searchset.type,
          matchCount: searchset.entry.length,
          continues: searchset.link.some(({ relation }) => relation === 'next'),
        }
      })
    ).toEqual([
      { status: '200 OK', type: 'searchset', matchCount: 1, continues: true },
      { status: '200 OK', type: 'searchset', matchCount: 0, continues: false },
    ])
  })

  it.each([
    { reason: 'a Bundle of another type', body: { resourceType: 'Bundle', type: 'collection' } },
    {
      reason: 'an entry with no request',
      body: { resourceType: 'Bundle', type: 'batch', entry: [{}] },
    },
    { reason: 'a resource that is no Bundle', body: { resourceType: 'Patient', id: 'a' } },
  ])('refuses $reason POSTed to the base', async ({ body }) => {
    // Act
    const answer = await runOnServer(SEEDS, (server) =>
      server.handle({
        ...bundleRequest('batch', []),
        body: Option.some(RequestBody.Json({ json: body })),
      })
    )

    // Assert
    expect({ status: answer.status, code: issueCodeOf(answer) }).toEqual({
      status: 400,
      code: 'invalid',
    })
  })
})
