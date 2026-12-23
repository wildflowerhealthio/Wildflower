import { ETag } from '@wildflowerhealthio/fhir-r4/http'
import { type DateTime, Option, Schema } from 'effect'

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

/** A submitted `meta`: its fields as the client sent them, which a write keeps beside the version it stamps. */
const SubmittedMeta = Schema.Record({ key: Schema.String, value: Schema.Unknown })

/** Any FHIR resource as JSON: its type, and every other field as the client sent it. */
const SubmittedResource = Schema.Struct(
  {
    resourceType: Schema.NonEmptyString,
    id: Schema.optional(Id),
    meta: Schema.optional(SubmittedMeta),
  },
  { key: Schema.String, value: Schema.Unknown }
)
type SubmittedResource = typeof SubmittedResource.Type

/** A submitted resource that names its own id: what an update and a seed carry. */
const IdentifiedResource = Schema.Struct(
  { resourceType: Schema.NonEmptyString, id: Id, meta: Schema.optional(SubmittedMeta) },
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

/** A stored resource as the JSON a client reads: `meta.versionId` a string, `meta.lastUpdated` an instant. */
type Json = typeof StoredResource.Encoded

/** The address `resource` is stored and read at. */
const literalReferenceOf = (resource: IdentifiedResource | StoredResource): LiteralReference =>
  `${resource.resourceType}/${resource.id}`

/** One version of a stored resource: `Patient/p-1/_history/2`. */
const versionedReferenceOf = (resource: StoredResource): string =>
  `${literalReferenceOf(resource)}/_history/${resource.meta.versionId}`

const decodeLastUpdated = Schema.decodeUnknownSync(Schema.DateTimeUtc)

/**
 * When `resource` says it was last updated, if it does. Throws on a
 * `meta.lastUpdated` that is not an instant: the seed naming it is wrong.
 */
const submittedLastUpdatedOf = (resource: IdentifiedResource): Option.Option<DateTime.Utc> =>
  Option.map(Option.fromNullable(resource.meta?.['lastUpdated']), (lastUpdated) =>
    decodeLastUpdated(lastUpdated)
  )

/** `resource` as the write at `writtenAt` that makes it version `versionId` stores it, the rest of its `meta` kept. */
const stamped = (
  resource: IdentifiedResource,
  versionId: VersionId,
  writtenAt: DateTime.Utc
): StoredResource => ({
  ...resource,
  meta: { ...resource.meta, versionId, lastUpdated: writtenAt },
})

/** `resource` as a first write at `writtenAt` stores it: version 1. */
const created = (resource: IdentifiedResource, writtenAt: DateTime.Utc): StoredResource =>
  stamped(resource, 1, writtenAt)

/** `resource` as a write at `writtenAt` over `previous` stores it: one version on. */
const updated = (
  previous: StoredResource,
  resource: IdentifiedResource,
  writtenAt: DateTime.Utc
): StoredResource => stamped(resource, previous.meta.versionId + 1, writtenAt)

/** `resource`'s version as the weak entity tag an `ETag` names it by: `W/"3"` (R4 § http.html#versioning). */
const weakETagOf = (resource: StoredResource): string =>
  ETag.fromVersionId(`${resource.meta.versionId}`)

const decodeVersionId = Schema.decodeOption(VersionId)

/** The version `entityTag` names, as an `If-Match` carries one, if it is the entity tag of a version. */
const versionIdOfEntityTag = (entityTag: string): Option.Option<VersionId> =>
  Option.flatMap(ETag.intoVersionId(entityTag), decodeVersionId)

/** `resource` as the JSON a client reads. */
const jsonOf: (resource: StoredResource) => Json = Schema.encodeSync(StoredResource)

export {
  created,
  Id,
  IdentifiedResource,
  type Json,
  jsonOf,
  type LiteralReference,
  literalReferenceOf,
  StoredResource as Schema,
  submittedLastUpdatedOf,
  SubmittedResource,
  type StoredResource as Type,
  updated,
  VersionId,
  versionedReferenceOf,
  versionIdOfEntityTag,
  weakETagOf,
}
