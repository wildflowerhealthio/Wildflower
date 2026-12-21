import { type DateTime, Schema } from 'effect'

/**
 * A resource as the server holds it: FHIR JSON of any type, carrying its id
 * and the `meta` its last write gave it.
 *
 * @packageDocumentation
 */

/** A resource's address under the FHIR base: `Patient/p-1`. */
type LiteralReference = `${string}/${string}`

/** A FHIR logical id: 1 to 64 of `A-Z a-z 0-9 - .` (R4 § datatypes.html#id). */
const Id = Schema.String.pipe(Schema.pattern(/^[A-Za-z0-9\-.]{1,64}$/u), Schema.brand('FhirId'))
type Id = typeof Id.Type

/** How many times a resource has been written, as `meta.versionId` carries it: `"1"` when created. */
const VersionId = Schema.NumberFromString.pipe(Schema.int(), Schema.positive())
type VersionId = typeof VersionId.Type

/** Any FHIR resource as JSON: its type, and every other field as the client sent it. */
const SubmittedResource = Schema.Struct(
  { resourceType: Schema.NonEmptyString, id: Schema.optional(Id) },
  { key: Schema.String, value: Schema.Unknown }
)
type SubmittedResource = typeof SubmittedResource.Type

/** A submitted resource that names its own id: what an update and a seed carry. */
const IdentifiedResource = Schema.Struct(
  { resourceType: Schema.NonEmptyString, id: Id },
  { key: Schema.String, value: Schema.Unknown }
)
type IdentifiedResource = typeof IdentifiedResource.Type

const StoredResource = Schema.Struct(
  {
    resourceType: Schema.NonEmptyString,
    id: Id,
    meta: Schema.Struct(
      { versionId: VersionId, lastUpdated: Schema.DateTimeUtc },
      { key: Schema.String, value: Schema.Unknown }
    ),
  },
  { key: Schema.String, value: Schema.Unknown }
)
type StoredResource = typeof StoredResource.Type

/** The address `resource` is stored and read at. */
declare const literalReferenceOf: (
  resource: IdentifiedResource | StoredResource
) => LiteralReference

/** `resource` as a first write at `writtenAt` stores it: version 1. */
declare const created: (resource: IdentifiedResource, writtenAt: DateTime.Utc) => StoredResource

/** `resource` as a write at `writtenAt` over `previous` stores it: one version on. */
declare const updated: (
  previous: StoredResource,
  resource: IdentifiedResource,
  writtenAt: DateTime.Utc
) => StoredResource

/** `resource`'s version as the weak entity tag an `ETag` and an `If-Match` name it by: `W/"3"`. */
declare const weakETagOf: (resource: StoredResource) => string

export {
  created,
  Id,
  IdentifiedResource,
  type LiteralReference,
  literalReferenceOf,
  StoredResource as Schema,
  SubmittedResource,
  type StoredResource as Type,
  updated,
  VersionId,
  weakETagOf,
}
