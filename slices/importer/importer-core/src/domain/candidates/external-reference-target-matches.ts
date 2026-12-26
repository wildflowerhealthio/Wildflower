/**
 * External reference target matches: the server resources matched to the target
 * of each external reference of an import, each graded.
 *
 * @remarks
 * An external reference names its target by an identifier no record of the
 * import carries (`RecordReferences.Type`'s `external`), so the server is
 * asked whether it holds that target
 * (`ExternalReferenceTargetCandidates.Type`), and what it holds is graded once,
 * as planning grades a record's matches (`gradeMatchesOfImport`). A logical
 * reference carries no resource, so its matches are all by identifier, and
 * nothing tells one apart.
 *
 * @packageDocumentation
 */
import { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import { type FhirResourceWithId, LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr, Option } from 'effect'

/** One external reference beside the server resources matched to its target, each with what it is a match on. */
type Entry = readonly [
  externalReference: LogicalReference.Type,
  matches: readonly ResourceMatch.GradedMatch[],
]

/** The matches of each external reference of an import, in the references' order. */
type Type = readonly Entry[]

/** The external reference target matches of `entries`: each external reference beside its matches. */
const fromEntries = (entries: Iterable<Entry>): Type => Arr.fromIterable(entries)

/** The matches of `externalReference`; none when the import holds no such external reference. */
const matchesOf = (
  externalReferenceTargetMatches: Type,
  externalReference: LogicalReference.Type
): readonly ResourceMatch.GradedMatch[] =>
  Arr.findFirst(externalReferenceTargetMatches, ([held]) =>
    LogicalReference.equivalence(held, externalReference)
  ).pipe(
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
  Arr.filterMap(externalReferenceTargetMatches, ([externalReference, matches]) =>
    Option.map(
      ResourceMatch.onlyCertainMatchAmong(matches),
      (certainMatch) => [externalReference, certainMatch] as const
    )
  )

export { certainMatches, fromEntries, matchesOf }
export type { Entry, Type }
