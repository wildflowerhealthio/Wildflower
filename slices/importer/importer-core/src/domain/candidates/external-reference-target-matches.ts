/**
 * External reference target matches: the server resources matched to the target
 * of each external reference of an import, each graded.
 *
 * @remarks
 * They are the candidates Find gave for each external reference
 * (`ExternalReferenceTargetCandidates.Type`), graded once, as planning
 * grades a record's candidates (`gradeCandidatesOfImport`). A logical
 * reference carries no resource, so its matches are all by identifier, and
 * nothing says one is another entity's.
 *
 * @packageDocumentation
 */
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, HashMap, Option } from 'effect'

/** One external reference beside the server resources matched to its target, each with what it is a match on. */
type Entry = readonly [
  externalReference: LogicalReference.Type,
  matches: readonly ResourceMatch.Type[],
]

/** The matches of each external reference of an import, each entry under its reference's key (`LogicalReference.key`). */
type Type = HashMap.HashMap<LogicalReference.Key, Entry>

/** The external reference target matches of `entries`: each external reference beside its matches. */
const fromEntries = (entries: Iterable<Entry>): Type =>
  HashMap.fromIterable(
    Array.from(entries, (entry) => [LogicalReference.key(entry[0]), entry] as const)
  )

/** The matches of `externalReference`; none when the import holds no such external reference. */
const matchesOf = (
  externalReferenceTargetMatches: Type,
  externalReference: LogicalReference.Type
): readonly ResourceMatch.Type[] =>
  HashMap.get(externalReferenceTargetMatches, LogicalReference.key(externalReference)).pipe(
    Option.map(([, matches]) => matches),
    Option.getOrElse(() => [])
  )

/**
 * The certain match of each external reference that has one
 * (`ResourceMatch.onlyCertainMatchAmong`), beside the reference: the server
 * record a reference to its target lands on.
 */
const certainMatches = (
  externalReferenceTargetMatches: Type
): readonly (readonly [LogicalReference.Type, FhirResourceWithId])[] =>
  Arr.filterMap(HashMap.toValues(externalReferenceTargetMatches), ([externalReference, matches]) =>
    Option.map(
      ResourceMatch.onlyCertainMatchAmong(matches),
      (certainMatch) => [externalReference, certainMatch] as const
    )
  )

export { certainMatches, fromEntries, matchesOf }
export type { Entry, Type }
