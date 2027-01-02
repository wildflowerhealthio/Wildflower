import { stripTrailingSlash } from '@wildflowerhealthio/kitchen-sink'
import { Data, type DateTime, Option } from 'effect'

/**
 * One HTTP exchange with a FHIR server, with the transport taken out: what a
 * request asks and what the server answers, as plain values.
 *
 * @remarks
 * The adapter that puts a server behind an `HttpClient` (in
 * `fhir-r4-react/smart/in-process`) is the only thing that turns these to and from HTTP.
 *
 * @packageDocumentation
 */

/** What a request carries as its body, when it has one. */
type RequestBody = Data.TaggedEnum<{
  /** A resource or a Bundle, parsed from `application/fhir+json`. */
  Json: { readonly json: unknown }
  /** A `POST <Type>/_search`'s parameters, from `application/x-www-form-urlencoded`. */
  Form: { readonly parameters: URLSearchParams }
}>

interface FhirRequest {
  /** As sent: `GET`, `POST`, `PUT`, or one the server refuses. */
  readonly method: string
  /** The path and query under the FHIR base, with no leading slash: `Patient/p-1`, `Observation?patient=p-1`, the empty string for the base. */
  readonly target: string
  /** The `If-Match` header: the entity tag of the version an update expects to replace. */
  readonly ifMatch: Option.Option<string>
  /** `None` on a read and a `GET` search. */
  readonly body: Option.Option<RequestBody>
}

interface FhirResponse {
  readonly status: number
  /** The resource, Bundle or OperationOutcome answered. */
  readonly body: unknown
  /** The stored resource's weak entity tag, on a read and a write. */
  readonly eTag: Option.Option<string>
  /** The stored resource's `meta.lastUpdated`, on a read and a write: the `Last-Modified` header. */
  readonly lastModified: Option.Option<DateTime.Utc>
  /** Where a created resource now lives, as an absolute URL. */
  readonly location: Option.Option<URL>
}

const RequestBody = Data.taggedEnum<RequestBody>()

/** An answer naming no stored resource: a search's, a Bundle's, a refusal's. */
const bodyOnlyResponse = (status: number, body: unknown): FhirResponse => ({
  status,
  body,
  eTag: Option.none(),
  lastModified: Option.none(),
  location: Option.none(),
})

/** The segments of `target`'s path under the FHIR base: none for the base itself, however it is written. */
const pathSegmentsOf = (target: string): readonly string[] =>
  (target.split('?')[0] ?? '').split('/').filter((segment) => segment !== '')

/** `target`, a path and query under the FHIR base, as the absolute URL an answer names it by. */
const urlUnderBase = (baseUrl: URL, target: string): URL =>
  new URL(`${stripTrailingSlash(baseUrl.href)}/${target}`)

export {
  bodyOnlyResponse,
  type FhirRequest,
  type FhirResponse,
  pathSegmentsOf,
  RequestBody,
  urlUnderBase,
}
