import {
  CopiedName,
  DecodeDiagnosticQuestion,
  unreadFieldsOf,
} from '@wildflowerhealthio/decode-diagnostics'
/**
 * FHIR JSON as a file holds it, before any schema decodes it: which
 * resources are in it, and of which types.
 *
 * @remarks
 * For decode diagnostic questions about bodies a schema did not decode, or decoded
 * and dropped: what a FHIR server kind claimed, and what no kind claimed.
 * A type is copied from the file, so it leaves this module only when it is
 * one R4 defines ({@link showableTypeOf}).
 *
 * @packageDocumentation
 */
import { ResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Option, pipe, Schema } from 'effect'

/** The part of any resource read here: its type. */
const ResourceTypedObjectSchema = Schema.Struct({ resourceType: Schema.String })

/** The part of a Bundle read here: its entries, each read on its own ({@link LooseBundleEntrySchema}). */
const LooseBundleSchema = Schema.Struct({
  resourceType: Schema.Literal('Bundle'),
  entry: Schema.optionalWith(Schema.Array(Schema.Unknown), { default: () => [] }),
})

/** The part of a Bundle's entry read here: its resource. */
const LooseBundleEntrySchema = Schema.Struct({ resource: Schema.optional(Schema.Unknown) })

const decodeResourceTypedObject = Schema.decodeUnknownOption(ResourceTypedObjectSchema)

const decodeLooseBundle = Schema.decodeUnknownOption(LooseBundleSchema)

const decodeLooseBundleEntry = Schema.decodeUnknownOption(LooseBundleEntrySchema)

/** The resource `entry` holds, if it is a Bundle's entry holding one; one that is no object is not. */
const resourceIfEntry = (entry: unknown): Option.Option<unknown> =>
  Option.flatMapNullable(decodeLooseBundleEntry(entry), ({ resource }) => resource)

/** The type `json` names, as the file wrote it, if it is a resource: an object with a string `resourceType`. */
const resourceTypeIfAny = (json: unknown): Option.Option<string> =>
  Option.map(decodeResourceTypedObject(json), ({ resourceType }) => resourceType)

/**
 * The type of `resource` as an answer may show it: its type when R4 defines
 * it, else {@link CopiedName.OTHER}, as for a value that names no type.
 */
const showableTypeOf = (resource: unknown): string =>
  pipe(
    resourceTypeIfAny(resource),
    Option.filter(ResourceType.is),
    Option.getOrElse(() => CopiedName.OTHER)
  )

/** The resources `json`'s entries hold, if it is a Bundle; an entry with none left out. */
const bundledResourcesIn = (json: unknown): Option.Option<readonly unknown[]> =>
  Option.map(decodeLooseBundle(json), ({ entry }) => Arr.filterMap(entry, resourceIfEntry))

/** The resources of `resourceType` in `json`: among a Bundle's, or `json` itself. */
const resourcesOfTypeIn = (resourceType: ResourceType.Type, json: unknown): readonly unknown[] =>
  Option.getOrElse(bundledResourcesIn(json), () => [json]).filter((resource) =>
    Option.contains(resourceTypeIfAny(resource), resourceType)
  )

/**
 * The type of each resource in `json`, as an answer may show it
 * ({@link showableTypeOf}): `json`'s own, then, if it is a Bundle, each of
 * its resources'. None if `json` is no resource.
 */
const resourceTypesIn = (json: unknown): readonly string[] =>
  Option.isSome(resourceTypeIfAny(json))
    ? [json, ...Option.getOrElse(bundledResourcesIn(json), () => [])].map(showableTypeOf)
    : []

/**
 * The fields `schema` does not read of each resource of `resourceType` in
 * `json`, summed: every path under the type (`Patient.name[].nickname`), and
 * a resource read whole once under `every field read`. No counts when `json`
 * holds no such resource.
 */
const unreadFieldsOfTypeIn = <A, I>(
  resourceType: ResourceType.Type,
  schema: Schema.Schema<A, I>,
  json: unknown
): DecodeDiagnosticQuestion.Answer =>
  Arr.reduce(
    resourcesOfTypeIn(resourceType, json).map((resource) =>
      unreadFieldsOf(schema, resource, [resourceType])
    ),
    new Map(),
    DecodeDiagnosticQuestion.sumOfAnswers
  )

export {
  bundledResourcesIn,
  resourcesOfTypeIn,
  resourceTypesIn,
  showableTypeOf,
  unreadFieldsOfTypeIn,
}
