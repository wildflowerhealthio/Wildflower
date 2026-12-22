import {
  HttpClient,
  HttpClientError,
  type HttpClientRequest,
  HttpClientResponse,
} from '@effect/platform'
import {
  type FhirRequest,
  type FhirResponse,
  RequestBody,
  type Server,
} from '@wildflowerhealthio/fhir-r4-in-process-server'
import { trimTrailingSlashes } from '@wildflowerhealthio/fhir-r4/clients'
import { DateTime, Effect, Either, Layer, Match, Option, Record as Rec, Schema } from 'effect'

import { addressedUnderFhirBase } from './smart-client.ts'
import { decodeFhirBaseUrl } from './smart-connection.ts'

/**
 * HTTP to and from an in-process FHIR server: an `HttpClient` request as the
 * `FhirRequest` it makes, and the server's `FhirResponse` as the HTTP
 * response a client reads.
 *
 * @packageDocumentation
 */

/** The media type of a `POST <Type>/_search`'s form. */
const FORM_MEDIA_TYPE = 'application/x-www-form-urlencoded'

/** The path and query of `url` under `baseUrl`, or `None` when it is anywhere else. */
const targetUnderBase = (baseUrl: URL, url: URL): Option.Option<string> =>
  Option.map(
    Either.getRight(addressedUnderFhirBase(url.href, decodeFhirBaseUrl(baseUrl.href))),
    () =>
      `${url.pathname}${url.search}`
        .slice(trimTrailingSlashes(baseUrl.pathname).length)
        .replace(/^\/+/u, '')
  )

const parseJson = Schema.decodeUnknownOption(Schema.parseJson())

/**
 * `text` as the body the server reads. Text that is not JSON is handed on as
 * the string it is, which the server refuses as it does any body that is not
 * a resource.
 */
const requestBodyOf = (text: string, mediaType: string): RequestBody =>
  mediaType.startsWith(FORM_MEDIA_TYPE)
    ? RequestBody.Form({ parameters: new URLSearchParams(text) })
    : RequestBody.Json({ json: Option.getOrElse(parseJson(text), () => text) })

/**
 * The body `request` carries. The FHIR clients send every body as encoded
 * text; a stream, form data or a raw body is a request the server cannot be
 * asked.
 */
const bodyOf = (
  request: HttpClientRequest.HttpClientRequest
): Effect.Effect<Option.Option<RequestBody>, HttpClientError.RequestError> =>
  Match.value(request.body).pipe(
    Match.tag('Empty', () => Effect.succeedNone),
    Match.tag('Uint8Array', ({ body, contentType }) =>
      Effect.succeedSome(requestBodyOf(new TextDecoder().decode(body), contentType))
    ),
    Match.orElse(({ _tag }) =>
      Effect.fail(
        new HttpClientError.RequestError({
          request,
          reason: 'Encode',
          description: `An in-process FHIR server takes a body of text, not ${_tag}`,
        })
      )
    )
  )

/** `response` as HTTP: its body as FHIR JSON, and the headers its stored resource gives it. */
const webResponseOf = ({ status, body, eTag, lastModified, location }: FhirResponse): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/fhir+json',
      ...Rec.getSomes({
        etag: eTag,
        'last-modified': Option.map(lastModified, (at) => DateTime.toDateUtc(at).toUTCString()),
        location: Option.map(location, (url) => url.href),
      }),
    },
  })

/**
 * The transport that answers every request under `server`'s base from
 * `server`, in place of the network.
 *
 * @remarks
 * A request anywhere else fails as one that got no answer, as a page with no
 * network sees it: nothing here ever sends one.
 */
const inProcessTransport = (server: Server.Type): Layer.Layer<HttpClient.HttpClient> =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) =>
      Effect.gen(function* () {
        const target = yield* Effect.mapError(
          targetUnderBase(server.baseUrl, url),
          () =>
            new HttpClientError.RequestError({
              request,
              reason: 'Transport',
              description: `${url.href} is not under the in-process FHIR server at ${server.baseUrl.href}`,
            })
        )
        const fhirRequest: FhirRequest = {
          method: request.method,
          target,
          ifMatch: Option.fromNullable(request.headers['if-match']),
          body: yield* bodyOf(request),
        }
        const fhirResponse = yield* server.handle(fhirRequest)
        return HttpClientResponse.fromWeb(request, webResponseOf(fhirResponse))
      })
    )
  )

export { inProcessTransport }
