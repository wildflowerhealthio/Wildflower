/**
 * A stub of the signed-in server for the tests of what the launcher sends
 * it: every request is answered by a function of it, and recorded.
 */

import { HttpClient, HttpClientRequest, HttpClientResponse } from '@effect/platform'
import type { Either } from 'effect'
import { Effect, Layer } from 'effect'

import {
  ClientRegistrationHttpApiClient,
  HomeScreenHttpApiClient,
  ServerSupportHttpApiClient,
  SetContextHttpApiClient,
} from './clients/index.ts'
import { SignedInFhirBase } from './index.ts'

/** Where the stub server answers, and the FHIR base the launcher is signed in to. */
const SERVER_ORIGIN = 'https://ruth.wildflower.example'

/** A request the stub server saw. */
interface SeenRequest {
  readonly method: string
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  /** The body's media type; none for a request with no body. */
  readonly contentType: string | undefined
  /** The body, parsed as JSON; none for a request with no body. */
  readonly body: unknown
}

/** How the stub server answers one request: a status and a JSON body, or text, or none. */
interface StubAnswer {
  readonly status: number
  readonly body?: unknown
  readonly text?: string
}

type StubServices =
  | ClientRegistrationHttpApiClient
  | HomeScreenHttpApiClient
  | HttpClient.HttpClient
  | ServerSupportHttpApiClient
  | SetContextHttpApiClient
  | SignedInFhirBase

/** The URL `request` reaches the wire with: its URL and its query parameters, which the request keeps apart. */
const urlWithParamsOf = ({ url, urlParams }: HttpClientRequest.HttpClientRequest): string => {
  const urlWithParams = new URL(url)
  for (const [name, value] of urlParams) urlWithParams.searchParams.append(name, value)
  return urlWithParams.href
}

/** The answer a `Response` built from `answer` is. */
const responseOf = ({ status, body, text }: StubAnswer): Response => {
  if (text !== undefined) return new Response(text, { status })
  if (body === undefined) return new Response(null, { status })
  return Response.json(body, { status, headers: { 'content-type': 'application/fhir+json' } })
}

/**
 * Runs `effect` against a server answering each request with `answerOf`,
 * signed in at {@link SERVER_ORIGIN}, and gives what it ended with and every
 * request it sent, in order.
 */
const runAgainstServer = async <A, E>(
  effect: Effect.Effect<A, E, StubServices>,
  answerOf: (request: SeenRequest) => StubAnswer
): Promise<{
  readonly outcome: Either.Either<A, E>
  readonly requests: readonly SeenRequest[]
}> => {
  const requests: SeenRequest[] = []
  const recordingClient = HttpClient.make((request) => {
    const seen: SeenRequest = {
      method: request.method,
      url: urlWithParamsOf(request),
      headers: request.headers,
      contentType: request.body._tag === 'Uint8Array' ? request.body.contentType : undefined,
      body:
        request.body._tag === 'Uint8Array'
          ? JSON.parse(new TextDecoder().decode(request.body.body))
          : undefined,
    }
    requests.push(seen)
    return Effect.succeed(HttpClientResponse.fromWeb(request, responseOf(answerOf(seen))))
  })
  const server = Layer.succeed(
    HttpClient.HttpClient,
    recordingClient.pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl(SERVER_ORIGIN)))
  )
  const outcome = await Effect.runPromise(
    effect.pipe(
      Effect.either,
      Effect.provide(
        Layer.mergeAll(
          ClientRegistrationHttpApiClient.layer,
          HomeScreenHttpApiClient.layer,
          ServerSupportHttpApiClient.layer,
          SetContextHttpApiClient.layer
        ).pipe(Layer.provide(server))
      ),
      // What reads catalogs, by their whole URLs, as `catalogTransport` does.
      Effect.provideService(HttpClient.HttpClient, recordingClient),
      Effect.provide(SignedInFhirBase.layerOf(() => `${SERVER_ORIGIN}/`))
    )
  )
  return { outcome, requests }
}

export { runAgainstServer, SERVER_ORIGIN }
export type { SeenRequest, StubAnswer }
