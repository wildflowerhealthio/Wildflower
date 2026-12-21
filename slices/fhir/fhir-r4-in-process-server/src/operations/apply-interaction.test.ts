import { HttpStatus } from '@wildflowerhealthio/fhir-r4/clients'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { DateTime, Effect, FastCheck as fc, Option, Schema } from 'effect'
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

/** A request the server refuses, whatever it holds. */
const refusedRequestArbitrary: fc.Arbitrary<FhirRequest> = fc.constantFrom(
  { ...putRequest(identified({ resourceType: 'Patient', id: 'b' })), target: 'Patient/a' },
  putRequest(identified({ resourceType: 'Patient', id: 'a' }), Option.some('W/"9"')),
  getRequest('Patient/missing'),
  getRequest('Observation?nickname=x'),
  { ...getRequest('Patient/a'), method: 'DELETE' }
)

/** A batch-response or transaction-response entry, as far as a client reads it. */
const ResponseBundle = Schema.Struct({
  type: Schema.String,
  entry: Schema.Array(
    Schema.Struct({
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

/** `response` as the Bundle entry a batch would answer it with. */
const asEntry = (response: FhirResponse): (typeof ResponseBundle.Type)['entry'][number] => {
  const succeeded = HttpStatus.isSuccess(response.status)
  return {
    ...(succeeded ? { resource: response.body } : {}),
    response: {
      status: HttpStatus.lineOf(response.status),
      ...Option.match(response.eTag, { onNone: () => ({}), onSome: (etag) => ({ etag }) }),
      ...Option.match(response.location, {
        onNone: () => ({}),
        onSome: (location) => ({ location: location.href }),
      }),
      ...Option.match(response.lastModified, {
        onNone: () => ({}),
        onSome: (lastModified) => ({ lastModified: DateTime.formatIso(lastModified) }),
      }),
      ...(succeeded ? {} : { outcome: response.body }),
    },
  }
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
        fc.array(fc.oneof(appliedRequestArbitrary, refusedRequestArbitrary), { maxLength: 8 }),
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
            bundle: { type: 'batch-response', entry: oneByOne.answers.map(asEntry) },
            stored: oneByOne.stored,
          })
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('applies a transaction of entries the server carries out as the same batch applies them', () => {
    return fc.assert(
      fc.asyncProperty(
        fc.array(appliedRequestArbitrary, { maxLength: 8 }),
        fc.integer(),
        async (requests, seed) => {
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
          const inBatch = await runOnServer(
            SEEDS,
            (server) =>
              Effect.all({
                answer: server.handle(bundleRequest('batch', requests.map(submittedEntryOf))),
                stored: storedJson(server),
              }),
            seed
          )

          // Assert
          expect({
            status: inTransaction.answer.status,
            entries: decodeResponseBundle(inTransaction.answer.body).entry,
            stored: inTransaction.stored,
          }).toEqual({
            status: 200,
            entries: decodeResponseBundle(inBatch.answer.body).entry,
            stored: inBatch.stored,
          })
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('refuses a transaction with a refused entry whole, leaving the store exactly as it was', () => {
    return fc.assert(
      fc.asyncProperty(
        fc.array(appliedRequestArbitrary, { maxLength: 6 }),
        refusedRequestArbitrary,
        fc.nat(),
        async (requests, refused, position) => {
          // Act
          const refusedIndex = position % (requests.length + 1)
          const entries = requests.toSpliced(refusedIndex, 0, refused)
          const { before, answer, after } = await runOnServer(SEEDS, (server) =>
            Effect.all({
              before: storedJson(server),
              answer: server.handle(bundleRequest('transaction', entries.map(submittedEntryOf))),
              after: storedJson(server),
            })
          )
          const refusedAlone = await runOnServer(SEEDS, (server) => server.handle(refused))

          // Assert — the refusal is the refused entry's, under its own status;
          // what its diagnostics say past the entry's index depends on the
          // entries before it.
          const { code, diagnostics } = issueOf(answer)
          expect({
            status: answer.status,
            code,
            namesEntry: diagnostics?.startsWith(`Entry ${refusedIndex}: `),
            after,
          }).toEqual({
            status: refusedAlone.status,
            code: issueOf(refusedAlone).code,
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
            resource: {
              resourceType: 'Patient',
              id: 'a',
              meta: { versionId: '2', lastUpdated: '1970-01-01T00:00:00.000Z' },
            },
            response: { status: '200 OK', etag: 'W/"2"', lastModified: '1970-01-01T00:00:00.000Z' },
          },
          {
            resource: {
              resourceType: 'Patient',
              id: 'new',
              meta: { versionId: '1', lastUpdated: '1970-01-01T00:00:00.000Z' },
            },
            response: {
              status: '201 Created',
              etag: 'W/"1"',
              location: `${BASE_URL.href}/Patient/new/_history/1`,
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

  it('answers a batch of searches as searchInBatch reads it: a searchset per entry, its next link saying it was cut off', async () => {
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
      code: 'structure',
    })
  })
})
