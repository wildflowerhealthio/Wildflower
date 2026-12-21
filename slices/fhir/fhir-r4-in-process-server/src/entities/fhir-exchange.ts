import type { Data, Option } from 'effect'

/**
 * One HTTP exchange with a FHIR server, with the transport taken out: what a
 * request asks and what the server answers, as plain values.
 *
 * @remarks
 * The adapter that puts a server behind an `HttpClient` (in
 * `fhir-r4-react/smart`) is the only thing that turns these to and from HTTP.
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
  /** The path and query under the FHIR base, with no leading slash: `Patient/p-1`, `Observation?patient=p-1`, `` for the base. */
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
  /** Where a created resource now lives, as an absolute URL. */
  readonly location: Option.Option<URL>
}

declare const RequestBody: Data.TaggedEnum.Constructor<RequestBody>

export { type FhirRequest, type FhirResponse, RequestBody }
