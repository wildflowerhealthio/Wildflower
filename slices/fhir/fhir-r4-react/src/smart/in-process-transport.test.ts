import {
  HttpBody,
  HttpClient,
  type HttpClientError,
  HttpClientRequest,
  type HttpClientResponse,
} from '@effect/platform'
import {
  type FhirRequest,
  RequestBody,
  Server,
  StoredResource,
} from '@wildflowerhealthio/fhir-r4-in-process-server'
import { Effect, Option, Schema, TestContext } from 'effect'
import { describe, expect, test } from 'vite-plus/test'

import { inProcessTransport } from './in-process.ts'

const BASE_URL = new URL('https://in-process.invalid/fhir')

const PATIENT = Schema.decodeUnknownSync(StoredResource.IdentifiedResource)({
  resourceType: 'Patient',
  id: 'p-1',
})

/**
 * What came of sending `request` to a server holding {@link PATIENT}, on a
 * test clock standing at the epoch: the outcome `read` makes of it, and
 * the requests the server was asked.
 */
const sendToServer = <A, E>(
  request: HttpClientRequest.HttpClientRequest,
  read: (
    sent: Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError>
  ) => Effect.Effect<A, E>
): Promise<{
  readonly outcome: A
  readonly asked: readonly FhirRequest[]
}> =>
  Effect.gen(function* () {
    const server = yield* Server.make({ baseUrl: BASE_URL, seedResources: [PATIENT] })
    const asked: FhirRequest[] = []
    const recordingServer: Server.Type = {
      ...server,
      handle: (fhirRequest) => {
        asked.push(fhirRequest)
        return server.handle(fhirRequest)
      },
    }
    const outcome = yield* Effect.flatMap(HttpClient.HttpClient, (client) =>
      read(client.execute(request))
    ).pipe(Effect.provide(inProcessTransport(recordingServer)))
    return { outcome, asked }
  }).pipe(Effect.provide(TestContext.TestContext), Effect.runPromise)

/** A response's status, body, and the headers a FHIR server sets. */
const readWhole = (
  sent: Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError>
): Effect.Effect<
  {
    readonly status: number
    readonly body: unknown
    readonly headers: Readonly<Record<string, string | undefined>>
  },
  HttpClientError.HttpClientError
> =>
  Effect.flatMap(sent, ({ status, headers, json }) =>
    Effect.map(json, (body) => ({
      status,
      body,
      headers: {
        'content-type': headers['content-type'],
        etag: headers['etag'],
        'last-modified': headers['last-modified'],
        location: headers['location'],
      },
    }))
  )

describe('inProcessTransport', () => {
  const observation = { resourceType: 'Observation', id: 'o-1' }

  test.each<{
    readonly sent: string
    readonly request: HttpClientRequest.HttpClientRequest
    readonly asked: FhirRequest
  }>([
    {
      sent: 'a read',
      request: HttpClientRequest.get(`${BASE_URL.href}/Patient/p-1`),
      asked: { method: 'GET', target: 'Patient/p-1', ifMatch: Option.none(), body: Option.none() },
    },
    {
      sent: 'a search, its parameters in the URL and beside it',
      request: HttpClientRequest.get(`${BASE_URL.href}/Observation?code=a%7Cb`).pipe(
        HttpClientRequest.setUrlParam('_count', '2')
      ),
      asked: {
        method: 'GET',
        target: 'Observation?code=a%7Cb&_count=2',
        ifMatch: Option.none(),
        body: Option.none(),
      },
    },
    {
      sent: 'a search by form',
      request: HttpClientRequest.post(`${BASE_URL.href}/Observation/_search`).pipe(
        HttpClientRequest.bodyUrlParams({ code: 'a|b' })
      ),
      asked: {
        method: 'POST',
        target: 'Observation/_search',
        ifMatch: Option.none(),
        body: Option.some(RequestBody.Form({ parameters: new URLSearchParams([['code', 'a|b']]) })),
      },
    },
    {
      sent: 'a version-checked update',
      request: HttpClientRequest.put(`${BASE_URL.href}/Observation/o-1`).pipe(
        HttpClientRequest.setHeader('If-Match', 'W/"1"'),
        HttpClientRequest.bodyText(JSON.stringify(observation), 'application/fhir+json')
      ),
      asked: {
        method: 'PUT',
        target: 'Observation/o-1',
        ifMatch: Option.some('W/"1"'),
        body: Option.some(RequestBody.Json({ json: observation })),
      },
    },
    {
      sent: 'a Bundle to the base',
      request: HttpClientRequest.post(`${BASE_URL.href}/`).pipe(
        HttpClientRequest.bodyUnsafeJson({ resourceType: 'Bundle', type: 'batch' })
      ),
      asked: {
        method: 'POST',
        target: '',
        ifMatch: Option.none(),
        body: Option.some(RequestBody.Json({ json: { resourceType: 'Bundle', type: 'batch' } })),
      },
    },
  ])('asks the server for $sent', async ({ request, asked }) => {
    expect((await sendToServer(request, Effect.asVoid)).asked).toEqual([asked])
  })

  test('answers with the resource as FHIR JSON, and its version, write time and address as headers', async () => {
    const { outcome } = await sendToServer(
      HttpClientRequest.post(`${BASE_URL.href}/Observation`).pipe(
        HttpClientRequest.bodyUnsafeJson({ resourceType: 'Observation' })
      ),
      readWhole
    )

    const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(outcome.body)
    expect(outcome).toEqual({
      status: 201,
      body: {
        resourceType: 'Observation',
        id,
        meta: { versionId: '1', lastUpdated: '1970-01-01T00:00:00.000Z' },
      },
      headers: {
        'content-type': 'application/fhir+json',
        etag: 'W/"1"',
        'last-modified': 'Thu, 01 Jan 1970 00:00:00 GMT',
        location: `${BASE_URL.href}/Observation/${id}/_history/1`,
      },
    })
  })

  test('answers a body that is not JSON with a 400', async () => {
    const { outcome } = await sendToServer(
      HttpClientRequest.post(`${BASE_URL.href}/Observation`).pipe(
        HttpClientRequest.bodyText('{"resourceType":', 'application/fhir+json')
      ),
      readWhole
    )

    expect(outcome).toMatchObject({ status: 400, body: { resourceType: 'OperationOutcome' } })
  })

  test.each([
    { why: 'another origin', url: 'https://elsewhere.example/fhir/Patient/p-1' },
    { why: 'a path beside the base', url: 'https://in-process.invalid/fhir-admin/Patient/p-1' },
  ])('gives a request to $why no answer, and asks the server nothing', async ({ url }) => {
    const { outcome, asked } = await sendToServer(HttpClientRequest.get(url), Effect.flip)

    expect(outcome).toMatchObject({ _tag: 'RequestError', reason: 'Transport' })
    expect(asked).toEqual([])
  })

  test('fails a request whose body is not text before asking the server', async () => {
    const { outcome, asked } = await sendToServer(
      HttpClientRequest.post(`${BASE_URL.href}/Observation`).pipe(
        HttpClientRequest.setBody(HttpBody.formData(new FormData()))
      ),
      Effect.flip
    )

    expect(outcome).toMatchObject({ _tag: 'RequestError', reason: 'Encode' })
    expect(asked).toEqual([])
  })
})
