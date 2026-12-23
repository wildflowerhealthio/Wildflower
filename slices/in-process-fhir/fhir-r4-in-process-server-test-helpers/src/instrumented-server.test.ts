import {
  type FhirRequest,
  type FhirResponse,
  RequestBody,
  Server,
  StoredResource,
  type SubmittedBundle,
} from '@wildflowerhealthio/fhir-r4-in-process-server'
import { Effect, Fiber, Option, Schema, TestContext } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { InstrumentedServer } from './index.ts'

const seededPatient = Schema.decodeUnknownSync(StoredResource.IdentifiedResource)({
  resourceType: 'Patient',
  id: 'seeded',
})

/** What `use` makes of a wrapped server holding one Patient, and of the server it wraps, on a clock standing still. */
const runOnInstrumented = <A>(
  instruments: InstrumentedServer.Instruments,
  use: (server: InstrumentedServer.Type, wrapped: Server.Type) => Effect.Effect<A>
): Promise<A> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const wrapped = yield* Server.make({
        baseUrl: new URL('https://fhir.example/r4'),
        seedResources: [seededPatient],
      })
      const server = yield* InstrumentedServer.make(wrapped, instruments)
      return yield* use(server, wrapped)
    }).pipe(Effect.provide(TestContext.TestContext))
  )

const readOf = (target: string): FhirRequest => ({
  method: 'GET',
  target,
  ifMatch: Option.none(),
  body: Option.none(),
})

/** `PUT Patient/<id>` of a Patient of that id. */
const putPatient = (id: string): FhirRequest => ({
  method: 'PUT',
  target: `Patient/${id}`,
  ifMatch: Option.none(),
  body: Option.some(RequestBody.Json({ json: { resourceType: 'Patient', id } })),
})

const bundleOf = (
  type: SubmittedBundle.Type['type'],
  requests: readonly FhirRequest[]
): FhirRequest => ({
  method: 'POST',
  target: '',
  ifMatch: Option.none(),
  body: Option.some(
    RequestBody.Json({
      json: {
        resourceType: 'Bundle',
        type,
        entry: requests.map(({ method, target, body }) => ({
          request: { method, url: target },
          ...Option.match(Option.filter(body, RequestBody.$is('Json')), {
            onNone: () => ({}),
            onSome: ({ json }) => ({ resource: json }),
          }),
        })),
      },
    })
  ),
})

/** Refuses every request to `target`, saying `diagnostics` when given it. */
const refusing =
  (target: string, status: number, diagnostics: Option.Option<string> = Option.none()) =>
  (request: FhirRequest): Option.Option<InstrumentedServer.RefusalAnswer> =>
    request.target === target ? Option.some({ status, diagnostics }) : Option.none()

const refusalResponse = (status: number, diagnostics?: string): FhirResponse => ({
  status,
  body: {
    resourceType: 'OperationOutcome',
    issue: [
      {
        severity: 'error',
        code: 'processing',
        ...(diagnostics === undefined ? {} : { details: { text: diagnostics } }),
      },
    ],
  },
  eTag: Option.none(),
  lastModified: Option.none(),
  location: Option.none(),
})

const idsOf = (resources: readonly StoredResource.Type[]): readonly string[] =>
  resources.map(({ id }) => id)

const ResponseBundle = Schema.Struct({
  type: Schema.String,
  entry: Schema.Array(
    Schema.Struct({
      response: Schema.Struct({
        status: Schema.String,
        outcome: Schema.optional(Schema.Unknown),
      }),
    })
  ),
})
const responseBundleOf = (response: FhirResponse): typeof ResponseBundle.Type =>
  Schema.decodeUnknownSync(ResponseBundle)(response.body)

describe('InstrumentedServer', () => {
  it('should answer every request as the server it wraps does when told to refuse and hold nothing', async () => {
    // Arrange
    const requests = [
      readOf('Patient/seeded'),
      readOf('Patient/absent'),
      putPatient('a'),
      bundleOf('batch', [putPatient('b'), readOf('Patient/absent')]),
      bundleOf('transaction', [putPatient('c'), putPatient('a')]),
      { ...bundleOf('batch', []), body: Option.none() },
    ]
    const answersOf = (server: Server.Type): Effect.Effect<unknown> =>
      Effect.all([Effect.forEach(requests, server.handle), server.storedResources])

    // Act
    const instrumented = await runOnInstrumented({}, answersOf)
    const plain = await runOnInstrumented({}, (_, wrapped) => answersOf(wrapped))

    // Assert
    expect(instrumented).toEqual(plain)
  })

  it('should refuse a request sent alone, and leave the store as it was', async () => {
    const { response, stored } = await runOnInstrumented(
      { refusalOf: refusing('Patient/a', 422, Option.some('Not today')) },
      (server) =>
        Effect.all({
          response: server.handle(putPatient('a')),
          stored: server.storedResources,
        })
    )

    expect(response).toEqual(refusalResponse(422, 'Not today'))
    expect(idsOf(stored)).toEqual(['seeded'])
  })

  it('should refuse one entry of a batch alone, answering and applying the rest in order', async () => {
    const { response, stored } = await runOnInstrumented(
      { refusalOf: refusing('Patient/b', 422) },
      (server) =>
        Effect.all({
          response: server.handle(
            bundleOf('batch', [putPatient('a'), putPatient('b'), readOf('Patient/a')])
          ),
          stored: server.storedResources,
        })
    )

    // The read of a, after its write, finds it.
    const { type, entry } = responseBundleOf(response)
    expect({ type, statuses: entry.map((answered) => answered.response.status) }).toEqual({
      type: 'batch-response',
      statuses: ['201 Created', '422 Unprocessable Entity', '200 OK'],
    })
    expect(entry[1]?.response.outcome).toEqual(refusalResponse(422).body)
    expect(idsOf(stored).toSorted()).toEqual(['a', 'seeded'])
  })

  it('should answer a refused batch entry in the shape the server gives one it refuses itself', async () => {
    const response = await runOnInstrumented(
      { refusalOf: refusing('Patient/a', 404, Option.some('Gone')) },
      (server) => server.handle(bundleOf('batch', [putPatient('a'), readOf('Patient/absent')]))
    )

    // The raw entries, so that a key only one of them has shows.
    const refusedEntry = (code: string, diagnostics: string): unknown => ({
      response: {
        status: '404 Not Found',
        outcome: {
          resourceType: 'OperationOutcome',
          issue: [{ severity: 'error', code, details: { text: diagnostics } }],
        },
      },
    })
    expect(response.body).toStrictEqual({
      resourceType: 'Bundle',
      type: 'batch-response',
      entry: [
        refusedEntry('processing', 'Gone'),
        refusedEntry('not-found', 'Nothing is stored at Patient/absent'),
      ],
    })
  })

  it.each([
    { reason: Option.none(), diagnostics: 'Transaction failed at entry 1' },
    { reason: Option.some('stale'), diagnostics: 'Transaction failed at entry 1: stale' },
  ])(
    'should refuse a transaction whole at its first refused entry: $diagnostics',
    async ({ reason, diagnostics }) => {
      // Arrange
      const asked: string[] = []
      const refuseB = refusing('Patient/b', 400, reason)

      // Act
      const { response, stored } = await runOnInstrumented(
        {
          refusalOf: (request) => {
            asked.push(request.target)
            return refuseB(request)
          },
        },
        (server) =>
          Effect.all({
            response: server.handle(
              bundleOf('transaction', [putPatient('a'), putPatient('b'), putPatient('c')])
            ),
            stored: server.storedResources,
          })
      )

      // Assert
      expect(response).toEqual(refusalResponse(400, diagnostics))
      expect(idsOf(stored)).toEqual(['seeded'])
      expect(asked).toEqual(['Patient/a', 'Patient/b'])
    }
  )

  it('should hold a request until released, logged unanswered, and answer others meanwhile', async () => {
    // Arrange
    const { promise: released, resolve: release } = Promise.withResolvers<void>()

    // Act
    const answers = await runOnInstrumented(
      {
        holdUntil: ({ method }) =>
          method === 'PUT' ? Effect.promise(() => released) : Effect.void,
      },
      (server) =>
        Effect.gen(function* () {
          const heldWrite = yield* Effect.fork(server.handle(putPatient('a')))
          yield* Effect.yieldNow()
          const read = yield* server.handle(readOf('Patient/a'))
          const loggedWhileHeld = yield* server.loggedRequests
          release()
          const write = yield* Fiber.join(heldWrite)
          return { read, write, loggedWhileHeld, loggedAfter: yield* server.loggedRequests }
        })
    )

    // Assert — the read is answered before the held write is applied
    expect([answers.read.status, answers.write.status]).toEqual([404, 201])
    expect(answers.loggedWhileHeld).toEqual([
      { request: putPatient('a'), response: Option.none() },
      { request: readOf('Patient/a'), response: Option.some(answers.read) },
    ])
    expect(answers.loggedAfter).toEqual([
      { request: putPatient('a'), response: Option.some(answers.write) },
      { request: readOf('Patient/a'), response: Option.some(answers.read) },
    ])
  })

  it('should keep a held request its sender gave up on in the log, unanswered and never applied', async () => {
    const { logged, written } = await runOnInstrumented(
      { holdUntil: () => Effect.never },
      (server) =>
        Effect.gen(function* () {
          const heldWrite = yield* Effect.fork(server.handle(putPatient('a')))
          yield* Effect.yieldNow()
          yield* Fiber.interrupt(heldWrite)
          return yield* Effect.all({
            logged: server.loggedRequests,
            written: server.writtenResources,
          })
        })
    )

    expect(logged).toEqual([{ request: putPatient('a'), response: Option.none() }])
    expect(written).toEqual([])
  })

  it('should log a refused request with its refusal, on this server alone', async () => {
    const logs = await runOnInstrumented(
      { refusalOf: refusing('Patient/a', 500) },
      (server, wrapped) =>
        Effect.gen(function* () {
          const another = yield* InstrumentedServer.make(wrapped)
          yield* server.handle(putPatient('a'))
          return yield* Effect.all({
            ofServer: server.loggedRequests,
            ofAnother: another.loggedRequests,
          })
        })
    )

    expect(logs.ofServer).toEqual([
      { request: putPatient('a'), response: Option.some(refusalResponse(500)) },
    ])
    expect(logs.ofAnother).toEqual([])
  })

  it('should say what was written since it was wrapped, a seeded resource only once updated', async () => {
    const written = await runOnInstrumented({}, (server) =>
      Effect.all({
        atStart: server.writtenResources,
        afterCreate: Effect.zipRight(server.handle(putPatient('a')), server.writtenResources),
        afterUpdate: Effect.zipRight(server.handle(putPatient('seeded')), server.writtenResources),
      })
    )

    expect(written.atStart).toEqual([])
    expect(idsOf(written.afterCreate)).toEqual(['a'])
    expect(idsOf(written.afterUpdate).toSorted()).toEqual(['a', 'seeded'])
  })
})
