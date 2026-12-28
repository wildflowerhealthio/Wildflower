/**
 * A `404` an endpoint does not answer itself: the server has no such
 * endpoint, as a server older than this launcher has none of
 * `$set-context` or the client registration endpoint. Each endpoint that
 * declares its own `404` body declares this one after it, so a `404` its own
 * schema does not read is this.
 */

import { HttpApiSchema } from '@effect/platform'
import { Schema } from 'effect'

/** The server answered `404` with no body the endpoint gives: it has no such endpoint. */
class EndpointMissing extends Schema.TaggedError<EndpointMissing>()('EndpointMissing', {}) {}

/**
 * An answer read from any body at all, as text, as `encoded`: for a status
 * whose meaning is the status alone, whatever the server sent with it.
 */
const answeredWithAnyBody = <A, const Encoded>(
  answer: Schema.Schema<A, Encoded>,
  encoded: Encoded
): Schema.Schema<A, string> =>
  Schema.transform(Schema.String, answer, {
    strict: true,
    decode: () => encoded,
    encode: () => '',
  }).pipe(HttpApiSchema.withEncoding({ kind: 'Text' }))

/** {@link EndpointMissing}, read from whatever the `404` carried. */
const EndpointMissingSchema = answeredWithAnyBody(EndpointMissing, { _tag: 'EndpointMissing' })

export { answeredWithAnyBody, EndpointMissing, EndpointMissingSchema }
