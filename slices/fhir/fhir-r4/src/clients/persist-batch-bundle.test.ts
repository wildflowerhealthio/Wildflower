import {
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
} from '@effect/platform'
import { numRunsFor } from '@wildflowerhealthio/kitchen-sink/test'
import { Arbitrary, Effect, Either, FastCheck as fc, Layer, Schema } from 'effect'
import { describe, expect, it } from 'vite-plus/test'

import { withMandatoryId } from '../data-types/index.ts'
import {
  FhirResourceSchema,
  Patient,
  Observation,
  type FhirResource,
  type FhirResourceWithId,
  literalReferenceOf,
} from '../resources/index.ts'
import { FhirR4ResourcesHttpApiClient } from './fhir-r4-resources-http-api-client.ts'
import {
  BatchEntriesRejected,
  type BatchEntryOutcome,
  groupByStatus,
  NO_RESPONSE_STATUS,
  NOT_SENT_STATUS,
  persistBatchBundle,
  persistBatchBundleOrFail,
  persistTransactionBundle,
} from './persist-batch-bundle.ts'

/**
 * Covers the batch-bundle write — one `POST /` submission carrying N PUT
 * entries — reporting every entry's outcome as data (never raised).
 *
 * - **Wire shape**: the client posts a `Bundle{ type: 'batch' }` at `/` with
 *   one PUT entry per resource, addressed by `Type/id`.
 * - **Per-resource accounting**: each resource handed in gets a
 *   {@link BatchEntryOutcome} at its position — its echoed status, whether
 *   that status succeeded, and any OperationOutcome diagnostics. An error
 *   answer to the whole bundle attributes every resource to that answer's
 *   status; a bundle never sent (an encode failure, a request that could not
 *   be made), to the not-sent sentinel; a round trip with no status to report
 *   (transport, an unreadable `2xx`), to the no-response sentinel. Two resources
 *   under one `Type/id` are one entry, the last, whose outcome both positions
 *   get.
 */
describe('persistBatchBundle', () => {
  it('posts one Bundle{type:batch} to / with one PUT entry per resource', async () => {
    const captured = await runWith([makePatient('patient-1'), makeObservation('obs-1')], allOk)

    expect(captured.requests).toHaveLength(1)
    const [request] = captured.requests
    expect(request?.method).toBe('POST')
    expect(request?.url).toBe(`${TEST_ORIGIN}/`)
    expect(request?.body.resourceType).toBe('Bundle')
    expect(request?.body.type).toBe('batch')
    expect(request?.body.entry).toHaveLength(2)
    expect(request?.body.entry?.[0]?.request?.method).toBe('PUT')
    expect(request?.body.entry?.[0]?.request?.url).toBe('Patient/patient-1')
    expect(request?.body.entry?.[1]?.request?.url).toBe('Observation/obs-1')
  })

  it('posts each resource in its encoded wire form, with no null choice slots', async () => {
    // A decoded Observation holds every unset `effective[x]` as `null`; posted
    // as is, HFS reads `Observation.effective` as the null `effectiveDateTime`
    // and indexes no `date` for the period.
    const observation = Schema.decodeUnknownSync(withMandatoryId(Observation.Schema))({
      resourceType: 'Observation',
      id: 'hr-1',
      status: 'final',
      code: { coding: [{ system: 'http://loinc.org', code: '8867-4' }] },
      effectivePeriod: { start: '2026-09-10T14:00:00.000Z', end: '2026-09-10T15:00:00.000Z' },
    })
    const captured = await runWith([observation], allOk)

    const posted = captured.requests[0]?.body.entry?.[0]?.resource
    expect(posted).toEqual(
      JSON.parse(JSON.stringify(Schema.encodeSync(FhirResourceSchema)(observation)))
    )
    expect(posted).toMatchObject({
      effectivePeriod: { start: '2026-09-10T14:00:00.000Z', end: '2026-09-10T15:00:00.000Z' },
    })
    expect(posted).not.toHaveProperty('effectiveDateTime')
  })

  it('reports one outcome per resource with its echoed status, in submit order', async () => {
    const captured = await runWith(
      [makePatient('p-1'), makeObservation('o-1')],
      perEntry((_body, index) => ({ status: index === 0 ? '201 Created' : '200 OK' }))
    )

    expect(captured.outcomes).toEqual<BatchEntryOutcome[]>([
      { target: { label: 'Patient', id: 'p-1' }, status: '201 Created', ok: true, issues: [] },
      { target: { label: 'Observation', id: 'o-1' }, status: '200 OK', ok: true, issues: [] },
    ])
  })

  it('marks a per-entry non-2xx as not-ok without failing the batch', async () => {
    const captured = await runWith(
      [makePatient('ok-1'), makeObservation('bad-1')],
      perEntry((_body, index) => ({ status: index === 1 ? '404 Not Found' : '200 OK' }))
    )

    expect(captured.outcomes[0]?.ok).toBe(true)
    const failed = captured.outcomes[1]
    expect(failed?.ok).toBe(false)
    expect(failed?.status).toBe('404 Not Found')
    expect(failed?.target).toEqual({ label: 'Observation', id: 'bad-1' })
  })

  it('surfaces the server OperationOutcome diagnostics on a failed entry', async () => {
    const captured = await runWith(
      [makeObservation('ref-1')],
      perEntry(() => ({
        status: '422 Unprocessable Entity',
        outcome: {
          resourceType: 'OperationOutcome',
          issue: [
            { severity: 'error', code: 'invariant', diagnostics: 'Reference Patient/x not found' },
            { severity: 'warning', code: 'processing', details: { text: 'Coding not recognized' } },
          ],
        },
      }))
    )

    expect(captured.outcomes[0]?.issues).toEqual([
      { severity: 'error', code: 'invariant', text: 'Reference Patient/x not found' },
      { severity: 'warning', code: 'processing', text: 'Coding not recognized' },
    ])
  })

  it('attributes every entry to a 503 when the server is unavailable', async () => {
    const captured = await runWith(
      [makePatient('a'), makePatient('b')],
      rawResponse(new Response('', { status: 503 }))
    )
    expect(captured.outcomes).toEqual<BatchEntryOutcome[]>(
      ['a', 'b'].map((id) => ({
        target: { label: 'Patient', id },
        status: '503 Service Unavailable',
        ok: false,
        issues: [{ severity: 'error', code: 'exception', text: '' }],
      }))
    )
  })

  it('attributes every entry to an undeclared status, with the body as the issue', async () => {
    const captured = await runWith(
      [makePatient('a'), makePatient('b')],
      rawResponse(
        new Response('upstream connect error', {
          status: 502,
          headers: { 'content-type': 'text/plain' },
        })
      )
    )
    expect(captured.outcomes).toEqual<BatchEntryOutcome[]>(
      ['a', 'b'].map((id) => ({
        target: { label: 'Patient', id },
        status: '502 Bad Gateway',
        ok: false,
        issues: [{ severity: 'error', code: 'exception', text: 'upstream connect error' }],
      }))
    )
  })

  it('attributes every entry to the sentinel status when a 2xx body is not a response bundle', async () => {
    const captured = await runWith(
      [makePatient('a'), makePatient('b')],
      rawResponse(
        new Response(JSON.stringify({ resourceType: 'Patient' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
    )
    expect(captured.outcomes.map((outcome) => [outcome.target.id, outcome.status])).toEqual([
      ['a', NO_RESPONSE_STATUS],
      ['b', NO_RESPONSE_STATUS],
    ])
    expect(captured.outcomes.every((outcome) => !outcome.ok)).toBe(true)
    expect(captured.outcomes[0]?.issues[0]?.code).toBe('exception')
  })

  it('attributes every entry to the sentinel status, not a success, for an undeclared 2xx', async () => {
    // The server took the bundle, but which entries it wrote is unknown: its
    // own `201` would mark every entry written.
    const captured = await runWith(
      [makePatient('a'), makePatient('b')],
      rawResponse(
        new Response(JSON.stringify({ resourceType: 'Bundle', type: 'batch-response' }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        })
      )
    )
    expect(captured.outcomes.map((outcome) => [outcome.target.id, outcome.status])).toEqual([
      ['a', NO_RESPONSE_STATUS],
      ['b', NO_RESPONSE_STATUS],
    ])
    expect(captured.outcomes.every((outcome) => !outcome.ok)).toBe(true)
  })

  it('attributes every entry to the sentinel status when the request gets no answer', async () => {
    const outcomes = await Effect.runPromise(
      persistBatchBundle([makePatient('a'), makePatient('b')]).pipe(
        Effect.provide(
          FhirR4ResourcesHttpApiClient.layer.pipe(Layer.provide(failingTransportLayer))
        )
      )
    )
    expect(outcomes.map((outcome) => [outcome.target.id, outcome.status])).toEqual([
      ['a', NO_RESPONSE_STATUS],
      ['b', NO_RESPONSE_STATUS],
    ])
    expect(outcomes[0]?.issues[0]?.severity).toBe('error')
  })

  it('fails every entry without touching the wire when a resource holds a blank string', async () => {
    // FHIR forbids a blank `string`, so encode refuses one rather than posting it.
    const observation = Schema.decodeUnknownSync(withMandatoryId(Observation.Schema))({
      resourceType: 'Observation',
      id: 'blank-1',
      status: 'final',
      code: { text: 'Heart rate' },
    })
    const captured = await runWith(
      [makePatient('p-1'), { ...observation, code: { ...observation.code, text: '' } }],
      allOk
    )

    expect(captured.requests).toEqual([])
    expect(captured.outcomes.map((outcome) => outcome.target.id)).toEqual(['p-1', 'blank-1'])
    expect(captured.outcomes.every((outcome) => !outcome.ok)).toBe(true)
    expect(captured.outcomes.map((outcome) => outcome.status)).toEqual([
      NOT_SENT_STATUS,
      NOT_SENT_STATUS,
    ])
    expect(captured.outcomes[1]?.issues[0]?.severity).toBe('error')
  })

  it.each(['Encode', 'InvalidUrl'] as const)(
    'attributes every entry to the not-sent status when the request cannot be made (%s)',
    async (reason) => {
      const outcomes = await Effect.runPromise(
        persistBatchBundle([makePatient('a'), makePatient('b')]).pipe(
          Effect.provide(
            FhirR4ResourcesHttpApiClient.layer.pipe(Layer.provide(failingRequestLayer(reason)))
          )
        )
      )
      expect(outcomes.map((outcome) => [outcome.target.id, outcome.status])).toEqual([
        ['a', NOT_SENT_STATUS],
        ['b', NOT_SENT_STATUS],
      ])
    }
  )

  it('never issues a request for an empty batch', async () => {
    const captured = await runWith([], allOk)
    expect(captured.requests).toEqual([])
    expect(captured.outcomes).toEqual([])
  })
})

/**
 * Covers the transaction form of the write: the same submission typed
 * `transaction`, so the server lands every entry or none, and a refused
 * submission (the server answers the whole bundle with an error status and an
 * OperationOutcome rather than a per-entry response) gives every entry that
 * status and the server's issues. Two resources under one `Type/id` go out as
 * one entry, which a transaction requires.
 */
describe('persistTransactionBundle', () => {
  it('posts one Bundle{type:transaction} to / with one PUT entry per resource', async () => {
    const captured = await runWith(
      [makePatient('patient-1'), makeObservation('obs-1')],
      allOk,
      persistTransactionBundle
    )

    expect(captured.requests).toHaveLength(1)
    const [request] = captured.requests
    expect(request?.method).toBe('POST')
    expect(request?.url).toBe(`${TEST_ORIGIN}/`)
    expect(request?.body.type).toBe('transaction')
    expect(request?.body.entry?.map((entry) => entry.request?.url)).toEqual([
      'Patient/patient-1',
      'Observation/obs-1',
    ])
    expect(captured.outcomes.every((outcome) => outcome.ok)).toBe(true)
  })

  it('submits one entry per Type/id, the last occurrence, and gives each position its outcome', async () => {
    // Two overlapping exports of one record: a transaction naming it twice is
    // refused whole (FHIR R4 § 3.2.6), so it goes out once.
    const observationWithStatus = (status: string): FhirResourceWithId =>
      Schema.decodeUnknownSync(withMandatoryId(Observation.Schema))({
        resourceType: 'Observation',
        id: 'o-1',
        status,
        code: { text: 'Heart rate' },
      })
    const captured = await runWith(
      [observationWithStatus('preliminary'), makePatient('p-1'), observationWithStatus('final')],
      perEntry((_body, index) => ({ status: index === 0 ? '201 Created' : '200 OK' })),
      persistTransactionBundle
    )

    const entries = captured.requests[0]?.body.entry ?? []
    expect(entries.map((entry) => entry.request?.url)).toEqual(['Observation/o-1', 'Patient/p-1'])
    expect(entries[0]?.resource).toMatchObject({ status: 'final' })
    expect(captured.outcomes.map((outcome) => [outcome.target.id, outcome.status])).toEqual([
      ['o-1', '201 Created'],
      ['p-1', '200 OK'],
      ['o-1', '201 Created'],
    ])
  })

  it.each([
    {
      answer: '200 whose body is not a Bundle',
      response: () =>
        new Response(JSON.stringify({ resourceType: 'Patient' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      status: '200 OK',
    },
    {
      answer: '200 whose body is not JSON',
      response: () =>
        new Response('committed', { status: 200, headers: { 'content-type': 'application/json' } }),
      status: '200 OK',
    },
    {
      answer: 'undeclared 201',
      response: () =>
        new Response(JSON.stringify({ resourceType: 'Bundle', type: 'transaction-response' }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        }),
      status: '201 Created',
    },
  ])(
    'gives every entry a success under its status for a $answer, since a transaction lands whole',
    async ({ response, status }) => {
      const captured = await runWith(
        [makePatient('a'), makeObservation('b')],
        rawResponse(response()),
        persistTransactionBundle
      )
      expect(captured.outcomes).toEqual<BatchEntryOutcome[]>([
        { target: { label: 'Patient', id: 'a' }, status, ok: true, issues: [] },
        { target: { label: 'Observation', id: 'b' }, status, ok: true, issues: [] },
      ])
    }
  )

  it('gives every entry the no-response status for a 202 Accepted, which says the transaction is yet to be carried out', async () => {
    const captured = await runWith(
      [makePatient('a')],
      rawResponse(new Response(null, { status: 202 })),
      persistTransactionBundle
    )
    expect(captured.outcomes.map(({ status, ok }) => [status, ok])).toEqual([
      [NO_RESPONSE_STATUS, false],
    ])
  })

  it('gives an entry the transaction-response holds no response for a success, since a transaction lands whole', async () => {
    const captured = await runWith(
      [makePatient('a'), makeObservation('b')],
      (body) => bundleOk((body.entry ?? []).slice(1).map(() => ({ status: '201 Created' }))),
      persistTransactionBundle
    )
    expect(captured.outcomes.map(({ target, status, ok }) => [target.id, status, ok])).toEqual([
      ['a', '201 Created', true],
      ['b', '200 OK', true],
    ])
  })

  it('gives every entry the not-sent status, sending nothing, when a resource does not encode', async () => {
    const observation = Schema.decodeUnknownSync(withMandatoryId(Observation.Schema))({
      resourceType: 'Observation',
      id: 'blank-1',
      status: 'final',
      code: { text: 'Heart rate' },
    })
    const captured = await runWith(
      [makePatient('p-1'), { ...observation, code: { ...observation.code, text: '' } }],
      allOk,
      persistTransactionBundle
    )
    expect({
      requests: captured.requests,
      outcomes: captured.outcomes.map(({ status, ok }) => [status, ok]),
    }).toEqual({
      requests: [],
      outcomes: [
        [NOT_SENT_STATUS, false],
        [NOT_SENT_STATUS, false],
      ],
    })
  })

  it('gives every entry the no-response status when the transaction gets no answer', async () => {
    const outcomes = await Effect.runPromise(
      persistTransactionBundle([makePatient('a')]).pipe(
        Effect.provide(
          FhirR4ResourcesHttpApiClient.layer.pipe(Layer.provide(failingTransportLayer))
        )
      )
    )
    expect(outcomes.map(({ status, ok }) => [status, ok])).toEqual([[NO_RESPONSE_STATUS, false]])
  })

  it("gives every entry the refusal's status and the server's issues when it refuses the transaction", async () => {
    // HFS answers a transaction with a refused entry as a 400 and one
    // OperationOutcome for the bundle (fhir-r4-rust's batch_bundle_at_base).
    const refusal = new Response(
      JSON.stringify({
        resourceType: 'OperationOutcome',
        issue: [
          {
            severity: 'error',
            code: 'processing',
            diagnostics: 'Transaction failed at entry 1: resource type mismatch',
          },
        ],
      }),
      { status: 400, headers: { 'content-type': 'application/fhir+json' } }
    )
    const captured = await runWith(
      [makePatient('a'), makeObservation('b')],
      rawResponse(refusal),
      persistTransactionBundle
    )

    expect(captured.outcomes.map((outcome) => [outcome.target.id, outcome.status])).toEqual([
      ['a', '400 Bad Request'],
      ['b', '400 Bad Request'],
    ])
    expect(captured.outcomes.every((outcome) => !outcome.ok)).toBe(true)
    expect(captured.outcomes[1]?.issues).toEqual([
      {
        severity: 'error',
        code: 'processing',
        text: 'Transaction failed at entry 1: resource type mismatch',
      },
    ])
  })

  it('gives every entry the refusal status with an empty issue when a refusal has no body', async () => {
    const captured = await runWith(
      [makePatient('a'), makeObservation('b')],
      rawResponse(new Response('', { status: 400 })),
      persistTransactionBundle
    )
    expect(captured.outcomes).toEqual<BatchEntryOutcome[]>([
      {
        target: { label: 'Patient', id: 'a' },
        status: '400 Bad Request',
        ok: false,
        issues: [{ severity: 'error', code: 'exception', text: '' }],
      },
      {
        target: { label: 'Observation', id: 'b' },
        status: '400 Bad Request',
        ok: false,
        issues: [{ severity: 'error', code: 'exception', text: '' }],
      },
    ])
  })

  it('gives every entry the refusal status and the body as the issue when a refusal is plain text', async () => {
    const captured = await runWith(
      [makePatient('a'), makeObservation('b')],
      rawResponse(
        new Response('Bundle entry 1 is malformed', {
          status: 400,
          headers: { 'content-type': 'text/plain' },
        })
      ),
      persistTransactionBundle
    )
    expect(captured.outcomes.map((outcome) => [outcome.target.id, outcome.status])).toEqual([
      ['a', '400 Bad Request'],
      ['b', '400 Bad Request'],
    ])
    expect(captured.outcomes.every((outcome) => !outcome.ok)).toBe(true)
    expect(captured.outcomes[1]?.issues).toEqual([
      { severity: 'error', code: 'exception', text: 'Bundle entry 1 is malformed' },
    ])
  })
})

/**
 * Covers the failing form of the batch write: it succeeds with every outcome
 * when each entry is a 2xx, and otherwise fails naming each rejected entry's
 * target and status — a whole-submission failure rejecting every entry.
 */
describe('persistBatchBundleOrFail', () => {
  it('succeeds with every outcome when each entry is accepted', async () => {
    const result = await runOrFailWith(recordingHttpClientLayer([], allOk), [
      makePatient('p-1'),
      makeObservation('o-1'),
    ])

    expect(result).toEqual(
      Either.right([
        { target: { label: 'Patient', id: 'p-1' }, status: '200 OK', ok: true, issues: [] },
        { target: { label: 'Observation', id: 'o-1' }, status: '200 OK', ok: true, issues: [] },
      ])
    )
  })

  it('fails naming the target and status of a non-2xx entry', async () => {
    const result = await runOrFailWith(
      recordingHttpClientLayer(
        [],
        perEntry((_body, index) => ({
          status: index === 1 ? '422 Unprocessable Entity' : '200 OK',
        }))
      ),
      [makePatient('p-1'), makeObservation('o-1')]
    )

    expect(result._tag).toBe('Left')
    if (result._tag !== 'Left') return
    expect(result.left).toBeInstanceOf(BatchEntriesRejected)
    expect(result.left.submittedCount).toBe(2)
    expect(result.left.rejected.map((outcome) => [outcome.target, outcome.status])).toEqual([
      [{ label: 'Observation', id: 'o-1' }, '422 Unprocessable Entity'],
    ])
    expect(result.left.message).toBe(
      '1 of 2 batch entries were rejected: Observation/o-1 (422 Unprocessable Entity)'
    )
  })

  it('fails rejecting every entry when the submission never reaches the server', async () => {
    const result = await runOrFailWith(failingTransportLayer, [
      makePatient('p-1'),
      makeObservation('o-1'),
    ])

    expect(result._tag).toBe('Left')
    if (result._tag !== 'Left') return
    expect(result.left.rejected.map((outcome) => [outcome.target.id, outcome.status])).toEqual([
      ['p-1', NO_RESPONSE_STATUS],
      ['o-1', NO_RESPONSE_STATUS],
    ])
  })

  it('property: fails exactly when some entry is not a 2xx, rejecting exactly those entries', async () => {
    // One small observation, re-keyed per entry: only the statuses vary, and a
    // generated resource's size, which a schema change can multiply, would set
    // the run's time.
    const sampleObservation = Schema.decodeUnknownSync(Observation.Schema)({
      resourceType: 'Observation',
      status: 'final',
      code: { text: 'Heart rate' },
    })
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom('200 OK', '201 Created', '404 Not Found', '500 Server Error'), {
          minLength: 1,
          maxLength: 5,
        }),
        async (statuses) => {
          const resources = statuses.map((_, index) => ({ ...sampleObservation, id: `o-${index}` }))
          const result = await runOrFailWith(
            recordingHttpClientLayer(
              [],
              perEntry((_body, index) => ({ status: statuses[index] ?? '200 OK' }))
            ),
            resources
          )

          const expectedRejectedIds = statuses.flatMap((status, index) =>
            status.startsWith('2') ? [] : [`o-${index}`]
          )
          if (expectedRejectedIds.length === 0) {
            expect(result._tag).toBe('Right')
          } else {
            expect(result._tag).toBe('Left')
            if (result._tag !== 'Left') return
            expect(result.left.rejected.map((outcome) => outcome.target.id)).toEqual(
              expectedRejectedIds
            )
          }
        }
      ),
      { numRuns: numRunsFor({ base: 50 }) }
    )
  })
})

describe('groupByStatus', () => {
  const outcome = (id: string, status: string, ok: boolean): BatchEntryOutcome => ({
    target: { label: 'Observation', id },
    status,
    ok,
    issues: [],
  })

  it('groups outcomes by status, failures first, then by ascending code, the sentinel last in its band', () => {
    const outcomes = [
      outcome('a', '200 OK', true),
      outcome('b', NO_RESPONSE_STATUS, false),
      outcome('c', '422 Unprocessable Entity', false),
      outcome('d', '201 Created', true),
      outcome('e', '200 OK', true),
      outcome('f', '404 Not Found', false),
    ]

    const groups = groupByStatus(outcomes)

    expect(groups.map((group) => [group.status, group.ok])).toEqual([
      ['404 Not Found', false],
      ['422 Unprocessable Entity', false],
      [NO_RESPONSE_STATUS, false],
      ['200 OK', true],
      ['201 Created', true],
    ])
    expect(groups[3]?.outcomes.map((one) => one.target.id)).toEqual(['a', 'e'])
  })

  it('keeps every outcome exactly once', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.string(),
            status: fc.constantFrom('200 OK', '201 Created', '404 Not Found', NO_RESPONSE_STATUS),
          })
        ),
        (rows) => {
          const outcomes = rows.map(({ id, status }) => outcome(id, status, status.startsWith('2')))
          const grouped = groupByStatus(outcomes).flatMap((group) => group.outcomes)
          expect(asMultiset(grouped)).toEqual(asMultiset(outcomes))
        }
      ),
      { numRuns: numRunsFor({ base: 100 }) }
    )
  })
})

/** `outcomes` as a sorted list of their JSON, to compare as multisets. */
const asMultiset = (outcomes: readonly BatchEntryOutcome[]): readonly string[] =>
  outcomes.map((outcome) => JSON.stringify(outcome)).toSorted()

describe('literalReferenceOf', () => {
  it('is the resource type and logical id, joined by a slash', () => {
    expect(literalReferenceOf(makePatient('p-1'))).toBe('Patient/p-1')
    expect(literalReferenceOf(makeObservation('o-2'))).toBe('Observation/o-2')
  })
})

// Helpers

const TEST_ORIGIN = 'http://fhir-r4.test'

interface RecordedRequest {
  readonly method: string
  readonly url: string
  readonly body: RecordedBundle
}

interface RecordedBundle {
  readonly resourceType?: string
  readonly type?: string
  readonly entry?: readonly {
    readonly fullUrl?: string | null
    readonly request?: { readonly method?: string; readonly url?: string } | null
    readonly resource?: unknown
  }[]
}

const parseBody = (raw: string): RecordedBundle => {
  if (raw === '') return {}
  // External JSON parsed at this typed boundary; compared structurally only.
  const parsed: unknown = JSON.parse(raw)
  if (parsed === null || typeof parsed !== 'object') return {}
  return parsed
}

const genWithId = <A extends FhirResource, I>(
  schema: Schema.Schema<A, I>,
  id: string
): A & { readonly id: string } => {
  const value = fc.sample(Arbitrary.make(schema), { numRuns: 1, seed: 7 })[0]
  if (value === undefined) throw new Error('unreachable: one sample requested')
  return { ...value, id }
}

const makePatient = (id: string): FhirResourceWithId => genWithId(Patient.Schema, id)
const makeObservation = (id: string): FhirResourceWithId => genWithId(Observation.Schema, id)

/** One response entry the stub echoes: a status, and an optional OperationOutcome. */
interface EntryOverride {
  readonly status: string
  readonly outcome?: unknown
}

/** A responder is a function of the request body → the raw Response the stub returns. */
type Responder = (body: RecordedBundle) => Response

const bundleOk = (entries: readonly EntryOverride[]): Response =>
  new Response(
    JSON.stringify({
      resourceType: 'Bundle',
      type: 'batch-response',
      entry: entries.map((entry) => ({
        response: {
          status: entry.status,
          ...(entry.outcome === undefined ? {} : { outcome: entry.outcome }),
        },
      })),
    }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  )

const allOk: Responder = (body) => bundleOk((body.entry ?? []).map(() => ({ status: '200 OK' })))

const perEntry =
  (entryFor: (body: RecordedBundle, index: number) => EntryOverride): Responder =>
  (body) =>
    bundleOk((body.entry ?? []).map((_, index) => entryFor(body, index)))

const rawResponse =
  (response: Response): Responder =>
  () =>
    response

const recordingHttpClientLayer = (
  records: Array<RecordedRequest>,
  responder: Responder
): Layer.Layer<HttpClient.HttpClient> =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.mapRequest(
      HttpClient.make((request) => {
        const raw =
          request.body._tag === 'Uint8Array' ? new TextDecoder().decode(request.body.body) : ''
        const body = parseBody(raw)
        records.push({ method: request.method, url: request.url, body })
        return Effect.succeed(HttpClientResponse.fromWeb(request, responder(body).clone()))
      }),
      HttpClientRequest.prependUrl(TEST_ORIGIN)
    )
  )

/** An `HttpClient` whose every request fails as a {@link HttpClientError.RequestError} for `reason`. */
const failingRequestLayer = (
  reason: HttpClientError.RequestError['reason']
): Layer.Layer<HttpClient.HttpClient> =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.mapRequest(
      HttpClient.make((request) =>
        Effect.fail(new HttpClientError.RequestError({ request, reason, cause: 'offline' }))
      ),
      HttpClientRequest.prependUrl(TEST_ORIGIN)
    )
  )

/** An `HttpClient` whose every request fails before reaching a server. */
const failingTransportLayer: Layer.Layer<HttpClient.HttpClient> = failingRequestLayer('Transport')

const runOrFailWith = (
  httpClientLayer: Layer.Layer<HttpClient.HttpClient>,
  resources: ReadonlyArray<FhirResourceWithId>
): Promise<Either.Either<ReadonlyArray<BatchEntryOutcome>, BatchEntriesRejected>> =>
  Effect.runPromise(
    persistBatchBundleOrFail(resources).pipe(
      Effect.either,
      Effect.provide(FhirR4ResourcesHttpApiClient.layer.pipe(Layer.provide(httpClientLayer)))
    )
  )

const runWith = async (
  resources: ReadonlyArray<FhirResourceWithId>,
  responder: Responder,
  persist: typeof persistBatchBundle = persistBatchBundle
): Promise<{
  readonly requests: ReadonlyArray<RecordedRequest>
  readonly outcomes: ReadonlyArray<BatchEntryOutcome>
}> => {
  const records: Array<RecordedRequest> = []
  const clientLayer = FhirR4ResourcesHttpApiClient.layer.pipe(
    Layer.provide(recordingHttpClientLayer(records, responder))
  )
  const outcomes = await Effect.runPromise(persist(resources).pipe(Effect.provide(clientLayer)))
  return { requests: records, outcomes }
}
