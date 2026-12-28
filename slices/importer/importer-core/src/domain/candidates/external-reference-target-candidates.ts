/**
 * External reference target candidates: the server resources found, by
 * identifier, for the target of each external reference of an import, not
 * yet graded.
 *
 * @remarks
 * An external reference names its target by an identifier no record of the
 * import carries (`RecordReferences.Type`'s `external`), so the server is
 * asked whether it holds that target. A logical reference carries no
 * resource to search by name with, so its target is only ever found by
 * identifier. Planning grades what was found
 * (`ExternalReferenceTargetMatches.Type`), and nothing after reads this.
 *
 * @packageDocumentation
 */
import { type FhirResourceWithId, LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { HashMap } from 'effect'

/** One external reference beside the server resources found for its target, by identifier. */
type Entry = readonly [
  externalReference: LogicalReference.Type,
  resourcesFoundByIdentifier: readonly FhirResourceWithId[],
]

/** The server resources found for the target of each external reference of an import, each entry under its reference's key (`LogicalReference.key`). */
type Type = HashMap.HashMap<LogicalReference.Key, Entry>

/** The external reference target candidates of `entries`: each external reference beside the resources found for its target. */
const fromEntries = (entries: Iterable<Entry>): Type =>
  HashMap.fromIterable(
    Array.from(entries, (entry) => [LogicalReference.key(entry[0]), entry] as const)
  )

export { fromEntries }
export type { Entry, Type }
