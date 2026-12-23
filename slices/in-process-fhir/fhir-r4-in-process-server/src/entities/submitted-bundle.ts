import { Option, Schema } from 'effect'

import { type FhirRequest, pathSegmentsOf, RequestBody } from './fhir-exchange.ts'

/**
 * A `batch` or `transaction` Bundle as a client `POST`s it to the base: a
 * list of requests to make in one.
 *
 * @packageDocumentation
 */

/** The Bundle, as far as the server reads it: each entry's request and resource. */
const SubmittedBundle = Schema.Struct({
  resourceType: Schema.Literal('Bundle'),
  type: Schema.Literal('batch', 'transaction'),
  entry: Schema.optionalWith(
    Schema.Array(
      Schema.Struct({
        fullUrl: Schema.optional(Schema.NullOr(Schema.String)),
        request: Schema.Struct({
          method: Schema.String,
          url: Schema.String,
          ifMatch: Schema.optional(Schema.NullOr(Schema.String)),
        }),
        resource: Schema.optional(Schema.Unknown),
      })
    ),
    { default: () => [] }
  ),
})
type SubmittedBundle = typeof SubmittedBundle.Type

const decodeSubmittedBundle = Schema.decodeUnknownOption(SubmittedBundle)

/** The Bundle `request` submits, or `None` when it is any other request, or one the server would refuse as malformed. */
const ofRequest = ({ method, target, body }: FhirRequest): Option.Option<SubmittedBundle> =>
  method === 'POST' && pathSegmentsOf(target).length === 0
    ? body.pipe(
        Option.filter(RequestBody.$is('Json')),
        Option.flatMap(({ json }) => decodeSubmittedBundle(json))
      )
    : Option.none()

/** Each entry of `bundle` as the request it makes, in order. */
const entryRequestsOf = (bundle: SubmittedBundle): readonly FhirRequest[] =>
  bundle.entry.map(({ request, resource }) => ({
    method: request.method,
    target: request.url,
    ifMatch: Option.fromNullable(request.ifMatch),
    body: Option.map(Option.fromNullable(resource), (json) => RequestBody.Json({ json })),
  }))

export { entryRequestsOf, ofRequest, SubmittedBundle as Schema, type SubmittedBundle as Type }
