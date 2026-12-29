import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import {
  Array as Arr,
  DateTime,
  Duration,
  Effect,
  FastCheck as fc,
  Option,
  Schema,
  TestClock,
} from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { type FhirResponse, RequestBody, StoredResource } from './index.ts'
import {
  BASE_URL,
  getRequest,
  identified,
  issueCodeOf,
  postRequest,
  putRequest,
  runOnServer,
} from './server.test-helpers.ts'

const decodeStored = Schema.decodeUnknownSync(StoredResource.Schema)

/** A response as a test compares it whole: the `Option`s read out, the URL as text. */
const comparable = ({
  status,
  body,
  eTag,
  lastModified,
  location,
}: FhirResponse): {
  readonly status: number
  readonly body: unknown
  readonly eTag: string | null
  readonly lastModified: string | null
  readonly location: string | null
} => ({
  status,
  body,
  eTag: Option.getOrNull(eTag),
  lastModified: Option.getOrNull(Option.map(lastModified, DateTime.formatIso)),
  location: Option.getOrNull(Option.map(location, (url) => url.href)),
})

/** One write of a run of writes: the clock moved on by `millisLater`, then a `PUT` at an address from a small pool. */
const writeArbitrary = fc.record({
  resourceType: fc.constantFrom('Observation', 'Patient'),
  id: fc.constantFrom('a', 'b-1', 'c.2'),
  status: fc.constantFrom('final', 'amended'),
  millisLater: fc.integer({ min: 0, max: 86_400_000 }),
})

describe('Server', () => {
  it('stores each resource at its own type and id, at one version per write, stamped with its last write time', () => {
    return fc.assert(
      fc.asyncProperty(fc.array(writeArbitrary, { maxLength: 12 }), async (writes) => {
        // Act
        const { responses, stored } = await runOnServer([], (server) =>
          Effect.gen(function* () {
            const answered = yield* Effect.forEach(
              writes,
              ({ resourceType, id, status, millisLater }) =>
                Effect.zipRight(
                  TestClock.adjust(Duration.millis(millisLater)),
                  server.handle(putRequest(identified({ resourceType, id, status })))
                )
            )
            return { responses: answered, stored: yield* server.storedResources }
          })
        )

        // Assert — each address's writes, counted, with the time of the last.
        const writtenAt = Arr.scan(
          writes,
          0,
          (elapsed, { millisLater }) => elapsed + millisLater
        ).slice(1)
        const lastWriteOf = new Map(
          writes.map(({ resourceType, id, status }, index) => [
            `${resourceType}/${id}`,
            {
              status,
              versionId: writes
                .slice(0, index + 1)
                .filter(
                  (earlier) => `${earlier.resourceType}/${earlier.id}` === `${resourceType}/${id}`
                ).length,
              lastUpdated: DateTime.formatIso(DateTime.unsafeMake(writtenAt[index] ?? 0)),
            },
          ])
        )
        expect(
          stored
            .map((resource) => ({
              literalReference: StoredResource.literalReferenceOf(resource),
              status: resource['status'],
              versionId: resource.meta.versionId,
              lastUpdated: DateTime.formatIso(resource.meta.lastUpdated),
            }))
            .toSorted((left, right) => left.literalReference.localeCompare(right.literalReference))
        ).toEqual(
          [...lastWriteOf.entries()]
            .map(([literalReference, lastWrite]) => ({ literalReference, ...lastWrite }))
            .toSorted((left, right) => left.literalReference.localeCompare(right.literalReference))
        )
        expect(
          responses.map(({ status, eTag }) => ({ status, eTag: Option.getOrNull(eTag) }))
        ).toEqual(
          writes.map(({ resourceType, id }, index) => {
            const versionId = writes
              .slice(0, index + 1)
              .filter(
                (earlier) => earlier.resourceType === resourceType && earlier.id === id
              ).length
            return { status: versionId === 1 ? 201 : 200, eTag: `W/"${versionId}"` }
          })
        )
      }),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })

  it('keeps the last-updated time a seeded resource came with until a client writes it, and gives one without the time of seeding', async () => {
    // Arrange
    const dated = identified({
      resourceType: 'Patient',
      id: 'dated',
      meta: { lastUpdated: '2025-02-11T09:30:00.000Z' },
    })
    const undated = identified({ resourceType: 'Patient', id: 'undated' })
    const lastUpdatedOf = (response: FhirResponse): string =>
      DateTime.formatIso(decodeStored(response.body).meta.lastUpdated)

    // Act
    const answers = await runOnServer([dated, undated], (server) =>
      Effect.all({
        dated: server.handle(getRequest('Patient/dated')),
        undated: server.handle(getRequest('Patient/undated')),
        rewritten: server.handle(putRequest(dated)),
      })
    )

    // Assert
    expect({
      dated: lastUpdatedOf(answers.dated),
      undated: lastUpdatedOf(answers.undated),
      rewritten: lastUpdatedOf(answers.rewritten),
    }).toEqual({
      dated: '2025-02-11T09:30:00.000Z',
      undated: '1970-01-01T00:00:00.000Z',
      rewritten: '1970-01-01T00:00:00.000Z',
    })
  })

  it('creates each POSTed resource under a new id, at version 1, where its Location says', () => {
    return fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 8 }), fc.integer(), async (createCount, seed) => {
        // Act
        const { created, ids, readBack } = await runOnServer(
          [],
          (server) =>
            Effect.gen(function* () {
              const answers = yield* Effect.replicateEffect(
                server.handle(postRequest({ resourceType: 'Observation', status: 'final' })),
                createCount
              )
              const createdIds = answers.map(({ body }) => decodeStored(body).id)
              const reads = yield* Effect.forEach(createdIds, (id) =>
                server.handle(getRequest(`Observation/${id}`))
              )
              return { created: answers, ids: createdIds, readBack: reads }
            }),
          seed
        )

        // Assert
        expect(new Set(ids).size).toBe(createCount)
        expect(created.map(comparable)).toEqual(
          ids.map((id) => ({
            status: 201,
            body: {
              resourceType: 'Observation',
              id,
              status: 'final',
              meta: { versionId: '1', lastUpdated: '1970-01-01T00:00:00.000Z' },
            },
            eTag: 'W/"1"',
            lastModified: '1970-01-01T00:00:00.000Z',
            location: `${BASE_URL.href}/Observation/${id}/_history/1`,
          }))
        )
        expect(readBack.map(({ status, body }) => ({ status, body }))).toEqual(
          created.map(({ body }) => ({ status: 200, body }))
        )
      }),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })

  it('holds each seed resource as its first version, its meta kept beside the stamp', async () => {
    // Act
    const answer = await runOnServer(
      [
        identified({
          resourceType: 'Patient',
          id: 'p-1',
          meta: { source: 'seed', versionId: '7' },
        }),
      ],
      (server) => server.handle(getRequest('Patient/p-1'))
    )

    // Assert
    expect(comparable(answer)).toEqual({
      status: 200,
      body: {
        resourceType: 'Patient',
        id: 'p-1',
        meta: { source: 'seed', versionId: '1', lastUpdated: '1970-01-01T00:00:00.000Z' },
      },
      eTag: 'W/"1"',
      lastModified: '1970-01-01T00:00:00.000Z',
      location: null,
    })
  })

  it.each([
    { reason: 'the version stored', ifMatch: 'W/"1"', status: 200, versionId: 2 },
    { reason: 'the version stored, as a strong tag', ifMatch: '"1"', status: 200, versionId: 2 },
    { reason: 'a version since replaced', ifMatch: 'W/"2"', status: 412, versionId: 1 },
  ])(
    'answers an update whose If-Match names $reason with $status',
    async ({ ifMatch, status, versionId }) => {
      // Act
      const { answer, stored } = await runOnServer(
        [identified({ resourceType: 'Patient', id: 'p-1' })],
        (server) =>
          Effect.all({
            answer: server.handle(
              putRequest(
                identified({ resourceType: 'Patient', id: 'p-1', gender: 'other' }),
                Option.some(ifMatch)
              )
            ),
            stored: server.storedResources,
          })
      )

      // Assert
      expect({
        status: answer.status,
        versions: stored.map((resource) => resource.meta.versionId),
      }).toEqual({ status, versions: [versionId] })
    }
  )

  it.each([
    {
      reason: 'an update with If-Match where nothing is stored',
      request: putRequest(identified({ resourceType: 'Patient', id: 'p-2' }), Option.some('W/"1"')),
      status: 412,
      code: 'conflict',
    },
    {
      reason: 'an If-Match that is no entity tag',
      request: putRequest(identified({ resourceType: 'Patient', id: 'p-1' }), Option.some('1')),
      status: 412,
      code: 'conflict',
    },
    {
      reason: 'an update whose body names another id',
      request: {
        ...putRequest(identified({ resourceType: 'Patient', id: 'p-2' })),
        target: 'Patient/p-1',
      },
      status: 400,
      code: 'invalid',
    },
    {
      reason: 'an update whose body names no id',
      request: {
        ...putRequest(identified({ resourceType: 'Patient', id: 'p-1' })),
        body: Option.some(RequestBody.Json({ json: { resourceType: 'Patient' } })),
      },
      status: 400,
      code: 'required',
    },
    {
      reason: 'a create whose body is another type',
      request: { ...postRequest({ resourceType: 'Patient' }), target: 'Observation' },
      status: 400,
      code: 'invalid',
    },
    {
      reason: 'a create with no body',
      request: { ...getRequest('Patient'), method: 'POST' },
      status: 400,
      code: 'invalid',
    },
    {
      reason: 'a create whose body is a form',
      request: {
        ...getRequest('Patient'),
        method: 'POST',
        body: Option.some(RequestBody.Form({ parameters: new URLSearchParams() })),
      },
      status: 400,
      code: 'invalid',
    },
    {
      reason: 'a read of nothing stored',
      request: getRequest('Patient/p-2'),
      status: 404,
      code: 'not-found',
    },
    {
      reason: 'a type R4 lacks',
      request: getRequest('Prescription/p-1'),
      status: 404,
      code: 'not-supported',
    },
    {
      reason: 'a path past an instance',
      request: getRequest('Patient/p-1/_history/1'),
      status: 404,
      code: 'not-supported',
    },
    {
      reason: 'an id R4 does not allow',
      request: getRequest('Patient/p_1'),
      status: 404,
      code: 'not-supported',
    },
    {
      reason: 'a method an instance lacks',
      request: { ...getRequest('Patient/p-1'), method: 'DELETE' },
      status: 405,
      code: 'not-supported',
    },
    { reason: 'a GET of the base', request: getRequest(''), status: 405, code: 'not-supported' },
    {
      reason: 'a PUT to a type',
      request: {
        ...putRequest(identified({ resourceType: 'Patient', id: 'p-1' })),
        target: 'Patient',
      },
      status: 405,
      code: 'not-supported',
    },
  ])(
    'refuses $reason with $status and an OperationOutcome, storing nothing',
    async ({ request, status, code }) => {
      // Act
      const { answer, stored } = await runOnServer(
        [identified({ resourceType: 'Patient', id: 'p-1' })],
        (server) => Effect.all({ answer: server.handle(request), stored: server.storedResources })
      )

      // Assert
      expect({
        status: answer.status,
        code: issueCodeOf(answer),
        stored: stored.map((resource) => [
          StoredResource.literalReferenceOf(resource),
          resource.meta.versionId,
        ]),
      }).toEqual({ status, code, stored: [['Patient/p-1', 1]] })
    }
  )
})
