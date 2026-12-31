/**
 * The FHIR server's `Basic` endpoints as the launcher calls them to keep the
 * home screen (`home-screen/home-screen-resource.ts`): a search, a
 * conditional create and a version-checked update. The server's FHIR base
 * is its origin's root, so the paths are root-relative.
 *
 * Namespace module (`import { HomeScreenApi } from '@wildflowerhealthio/apps-core-js/http-api-definition'`).
 * Resources travel as FHIR JSON and are answered as JSON the caller decodes
 * (`storedHomeScreenOf`), so a stored home screen whose text does not decode
 * still arrives, to be shown and replaced.
 */

import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from '@effect/platform'
import { Schema } from 'effect'

/** A resource sent as FHIR JSON. */
const ResourcePayloadSchema = Schema.Record({ key: Schema.String, value: Schema.Unknown }).pipe(
  HttpApiSchema.withEncoding({ kind: 'Json', contentType: 'application/fhir+json' })
)

/** A searchset, read only for its entries' resources. */
const SearchsetSchema = Schema.Struct({
  resourceType: Schema.Literal('Bundle'),
  entry: Schema.optionalWith(
    Schema.Array(
      Schema.Struct({
        resource: Schema.Unknown,
        search: Schema.optional(Schema.Struct({ mode: Schema.optional(Schema.String) })),
      })
    ),
    { default: () => [] }
  ),
})
type Searchset = typeof SearchsetSchema.Type

/** What a conditional create answered: `201` with what it created, `200` with what it found. */
const CreatedSchema = Schema.transform(
  Schema.Unknown,
  Schema.TaggedStruct('Created', { resource: Schema.Unknown }),
  {
    strict: true,
    decode: (resource) => ({ _tag: 'Created' as const, resource }),
    encode: ({ resource }) => resource,
  }
)
const FoundSchema = Schema.transform(
  Schema.Unknown,
  Schema.TaggedStruct('Found', { resource: Schema.Unknown }),
  {
    strict: true,
    decode: (resource) => ({ _tag: 'Found' as const, resource }),
    encode: ({ resource }) => resource,
  }
)
type ConditionalCreateAnswer = typeof CreatedSchema.Type | typeof FoundSchema.Type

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

/**
 * `412` to an update: the resource's stored version is no longer the one
 * `If-Match` named, since something changed it, and nothing was written.
 */
class VersionChanged extends Schema.TaggedError<VersionChanged>()('VersionChanged', {}) {}

/** Ask for the stored resource back, which a write's answer is read for. */
const RETURN_REPRESENTATION = 'return=representation'

/**
 * - `SearchHomeScreen`: `GET /Basic?code=…&subject=…`.
 * - `CreateHomeScreen`: `POST /Basic` with `If-None-Exist`, so a second
 *   create finds the first one's resource (`200`) rather than making another.
 * - `UpdateHomeScreen`: `PUT /Basic/{id}` with `If-Match`; `412` when the
 *   stored version has moved on.
 */
const httpApiGroup = HttpApiGroup.make('home-screen', { topLevel: false })
  .add(
    HttpApiEndpoint.get('SearchHomeScreen', '/Basic')
      .setUrlParams(Schema.Struct({ code: Schema.String, subject: Schema.String }))
      .addSuccess(SearchsetSchema)
  )
  .add(
    HttpApiEndpoint.post('CreateHomeScreen', '/Basic')
      .setHeaders(
        Schema.Struct({
          'if-none-exist': Schema.String,
          prefer: Schema.Literal(RETURN_REPRESENTATION),
        })
      )
      .setPayload(ResourcePayloadSchema)
      .addSuccess(CreatedSchema, { status: 201 })
      .addSuccess(FoundSchema, { status: 200 })
  )
  .add(
    HttpApiEndpoint.put('UpdateHomeScreen', '/Basic/:id')
      .setPath(Schema.Struct({ id: Schema.StringFromUriComponent }))
      .setHeaders(
        Schema.Struct({ 'if-match': Schema.String, prefer: Schema.Literal(RETURN_REPRESENTATION) })
      )
      .setPayload(ResourcePayloadSchema)
      .addSuccess(Schema.Unknown)
      .addError(answeredWithAnyBody(VersionChanged, { _tag: 'VersionChanged' }), { status: 412 })
  )

export { httpApiGroup, RETURN_REPRESENTATION, VersionChanged }
export type { ConditionalCreateAnswer, Searchset }
