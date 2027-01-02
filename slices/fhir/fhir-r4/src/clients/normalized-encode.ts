import { Either, Option, Predicate, type Record, Schema } from 'effect'

import { FhirResourceSchema, type FhirResource } from '../resources/index.ts'

/**
 * A resource as the wire object a content compare reads: encoded through its
 * schema, without its `id` and without the `meta` fields the server manages,
 * so two resources compare by content alone.
 *
 * @packageDocumentation
 */

/**
 * `meta` fields the server sets on write and echoes back on read. Compared
 * against a would-be write they would make every resource look changed,
 * because these values exist only on the server side.
 *
 * @remarks
 * `versionId` and `lastUpdated` are server-owned (§ 3.4.4.1); `source` is
 * client-stamped but by a *later* step (`withMetaSource` in the importer
 * shell) than the resources handed here, so it appears on the stored resource but
 * not on the wire form of the incoming resource. Dropping all three from both
 * sides is what lets the compare reflect a real content diff. `profile`,
 * `security`, `tag` are client-owned and *do* count as content — a re-import
 * that changes tags is a real diff.
 */
const SERVER_MANAGED_META_FIELDS = ['versionId', 'lastUpdated', 'source'] as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object'

const isServerManaged = (key: string): boolean =>
  (SERVER_MANAGED_META_FIELDS as readonly string[]).includes(key)

/** Whether a wire value says anything: neither absent, `null`, nor an empty list, which FHIR JSON never writes. */
const hasValue = (value: unknown): boolean =>
  value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0)

/**
 * A wire-form resource with the {@link SERVER_MANAGED_META_FIELDS} dropped from
 * its `meta`, and `meta` itself dropped when nothing left in it has a value
 * (every field `null` or `[]`): what a content compare or a field diff reads,
 * so a stored resource and a would-be write differ only where their content
 * does. Anything that is not an object, or has no `meta` object, is returned
 * as it is.
 */
const withoutServerManagedMeta = (encoded: unknown): unknown => {
  if (!isRecord(encoded)) return encoded
  const { meta, ...withoutMeta } = encoded
  if (!isRecord(meta)) return encoded
  const contentMeta = Object.fromEntries(
    Object.entries(meta).filter(([key]) => !isServerManaged(key))
  )
  return Object.values(contentMeta).some(hasValue)
    ? { ...withoutMeta, meta: contentMeta }
    : withoutMeta
}

/** A wire-form resource without its `id`: anything else is returned as it is. */
const withForbiddenId = (encoded: unknown): unknown => {
  if (!isRecord(encoded)) return encoded
  const { id: _id, ...rest } = encoded
  return rest
}

const encodeResource = Schema.encodeUnknownEither(FhirResourceSchema)

/**
 * Encode a resource through its schema and drop its `id` and the
 * server-managed meta fields — the wire object the content compare and the
 * field diff both work over, so a resource and a stored resource under another
 * id compare by content alone. `Option.none` when the resource does not
 * encode.
 */
const normalizedEncode = (resource: unknown): Option.Option<unknown> => {
  const encoded = encodeResource(resource)
  if (encoded._tag !== 'Right') return Option.none()
  return Option.some(withForbiddenId(withoutServerManagedMeta(encoded.right)))
}

/**
 * A resource's top-level fields as {@link normalizedEncode} writes them, by
 * name: no `id` and no server-managed `meta`. `Option.none` when it does not
 * encode to an object.
 */
const normalizedFieldsOf = (
  resource: FhirResource
): Option.Option<Record.ReadonlyRecord<string, unknown>> =>
  Option.filter(normalizedEncode(resource), Predicate.isRecord)

/**
 * A resource's every top-level field as its schema encodes it, by name, its
 * `id` and `meta` included. `Option.none` when it does not encode to an
 * object.
 */
const encodedFieldsOf = (
  resource: FhirResource
): Option.Option<Record.ReadonlyRecord<string, unknown>> =>
  Option.filter(Either.getRight(encodeResource(resource)), Predicate.isRecord)

export {
  encodedFieldsOf,
  hasValue,
  normalizedEncode,
  normalizedFieldsOf,
  SERVER_MANAGED_META_FIELDS,
  withoutServerManagedMeta,
}
