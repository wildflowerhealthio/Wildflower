/**
 * FHIR JSON as a file holds it, before any schema decodes it: which
 * resources are in it, and of which types.
 *
 * @remarks
 * For diagnostic questions about bodies a schema did not decode, or decoded
 * and dropped: what a FHIR server kind claimed, and what no kind claimed.
 * A type is copied from the file, so it leaves this module only when it is
 * one R4 defines ({@link showableTypeOf}).
 *
 * @packageDocumentation
 */
import { ResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import { CopiedName } from '@wildflowerhealthio/import-diagnostics'
import { Array as Arr, Option, pipe, Schema } from 'effect'

/** What is read of any resource: its type. */
const Typed = Schema.Struct({ resourceType: Schema.String })

/** What is read of a Bundle: its entries' resources. */
const Bundle = Schema.Struct({
  resourceType: Schema.Literal('Bundle'),
  entry: Schema.optionalWith(
    Schema.Array(Schema.Struct({ resource: Schema.optional(Schema.Unknown) })),
    { default: () => [] }
  ),
})

const decodeTyped = Schema.decodeUnknownOption(Typed)

const decodeBundle = Schema.decodeUnknownOption(Bundle)

/** The type `json` names, as the file wrote it, if it is a resource: an object with a string `resourceType`. */
const resourceTypeOf = (json: unknown): Option.Option<string> =>
  Option.map(decodeTyped(json), ({ resourceType }) => resourceType)

/**
 * The type of `resource` as an answer may show it: its type when R4 defines
 * it, else {@link CopiedName.OTHER}, as for a value that names no type.
 */
const showableTypeOf = (resource: unknown): string =>
  pipe(
    resourceTypeOf(resource),
    Option.filter(ResourceType.is),
    Option.getOrElse(() => CopiedName.OTHER)
  )

/** The resources `json`'s entries hold, if it is a Bundle; an entry with none left out. */
const bundledResourcesIn = (json: unknown): Option.Option<readonly unknown[]> =>
  Option.map(decodeBundle(json), ({ entry }) =>
    Arr.filterMap(entry, ({ resource }) => Option.fromNullable(resource))
  )

/** The resources of `resourceType` in `json`: among a Bundle's, or `json` itself. */
const resourcesOfTypeIn = (resourceType: ResourceType.Type, json: unknown): readonly unknown[] =>
  Option.getOrElse(bundledResourcesIn(json), () => [json]).filter((resource) =>
    Option.contains(resourceTypeOf(resource), resourceType)
  )

/**
 * The type of each resource in `json`, as an answer may show it
 * ({@link showableTypeOf}): `json`'s own, then, if it is a Bundle, each of
 * its resources'. None if `json` is no resource.
 */
const resourceTypesIn = (json: unknown): readonly string[] =>
  Option.isSome(resourceTypeOf(json))
    ? [json, ...Option.getOrElse(bundledResourcesIn(json), () => [])].map(showableTypeOf)
    : []

export { bundledResourcesIn, resourcesOfTypeIn, resourceTypesIn, showableTypeOf }
