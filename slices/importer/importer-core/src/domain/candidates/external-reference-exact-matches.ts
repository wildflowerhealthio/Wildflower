/**
 * External reference exact matches: the server resources found exactly, by
 * identifier, for the target of each external reference of an import.
 *
 * @remarks
 * An external reference names its target by an identifier no record of the
 * import carries (`RecordReferences.Type`'s `external`), so the server is
 * asked whether it holds that target. A logical reference carries no
 * resource to grade, so its target is only ever found exactly.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Option } from 'effect'

/** One external reference beside the server resources found exactly for its target, by identifier. */
type Entry = readonly [
  externalReference: LogicalReference.Type,
  resourcesFoundExactlyByIdentifier: readonly FhirResourceWithId[],
]

/** The exact matches of each external reference of an import, in the references' order. */
type Type = readonly Entry[]

/** The external reference exact matches of `entries`: each external reference beside its exact matches. */
const fromEntries = (entries: Iterable<Entry>): Type => Arr.fromIterable(entries)

/** The exact matches of `externalReference`; none when the import holds no such external reference. */
const exactMatchesOf = (
  externalReferenceExactMatches: Type,
  externalReference: LogicalReference.Type
): readonly FhirResourceWithId[] =>
  Arr.findFirst(externalReferenceExactMatches, ([held]) =>
    LogicalReference.equivalence(held, externalReference)
  ).pipe(
    Option.map(([, resourcesFoundExactlyByIdentifier]) => resourcesFoundExactlyByIdentifier),
    Option.getOrElse(() => [])
  )

export { exactMatchesOf, fromEntries }
export type { Entry, Type }
