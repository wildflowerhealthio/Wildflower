/**
 * A resource as a response body wrote it, read only as far as a diagnostic
 * question needs: its type, and a Bundle's entries.
 *
 * @remarks
 * For questions about bodies a schema did not decode, or decoded and
 * dropped: what a FHIR server kind claimed, and what no kind claimed. Its
 * type is copied from the file, so it is shown only when it is one R4
 * defines ({@link typeWordOf}).
 *
 * @packageDocumentation
 */
import { ResourceType } from '@wildflowerhealthio/fhir-r4/resources'
import { CopiedName } from '@wildflowerhealthio/import-diagnostics'
import { Array as Arr, Option, pipe, Schema } from 'effect'

/** What is read of any resource a body holds: its type. */
const Typed = Schema.Struct({ resourceType: Schema.String })

/** What is read of a Bundle a body holds: its entries' resources. */
const Bundle = Schema.Struct({
  resourceType: Schema.Literal('Bundle'),
  entry: Schema.optionalWith(
    Schema.Array(Schema.Struct({ resource: Schema.optional(Schema.Unknown) })),
    { default: () => [] }
  ),
})

const decodeTyped = Schema.decodeUnknownOption(Typed)

const decodeBundle = Schema.decodeUnknownOption(Bundle)

/** The type `json` names, if it is a resource: an object with a string `resourceType`. */
const resourceTypeOf = (json: unknown): Option.Option<string> =>
  Option.map(decodeTyped(json), ({ resourceType }) => resourceType)

/**
 * The word a resource's type is counted under: its type when R4 defines
 * it, else {@link CopiedName.OTHER}, as for a value that names no type.
 */
const typeWordOf = (json: unknown): string =>
  pipe(
    resourceTypeOf(json),
    Option.filter(ResourceType.is),
    Option.getOrElse(() => CopiedName.OTHER)
  )

/** The resources `json`'s entries hold, if it is a Bundle; an entry with none left out. */
const bundleEntriesOf = (json: unknown): Option.Option<readonly unknown[]> =>
  Option.map(decodeBundle(json), ({ entry }) =>
    Arr.filterMap(entry, ({ resource }) => Option.fromNullable(resource))
  )

/** The resources a body holds: a Bundle's entries' resources, or the body itself. */
const resourcesOf = (json: unknown): readonly unknown[] =>
  Option.getOrElse(bundleEntriesOf(json), () => [json])

/** The resources of `resourceType` a body holds, as {@link resourcesOf} finds them. */
const resourcesOfType = (resourceType: ResourceType.Type, json: unknown): readonly unknown[] =>
  resourcesOf(json).filter((resource) => Option.contains(resourceTypeOf(resource), resourceType))

export { bundleEntriesOf, resourcesOfType, resourceTypeOf, typeWordOf }
