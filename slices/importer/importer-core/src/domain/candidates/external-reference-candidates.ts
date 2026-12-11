/**
 * External reference candidates: the server records found for the target of
 * each external reference of an import.
 *
 * @remarks
 * An external reference names its target by an identifier no record of the
 * import carries (`RecordReferences.Type`'s `external`), so the server is
 * asked whether it holds that target.
 *
 * @packageDocumentation
 */
import type { ResourceMatch } from '@wildflowerhealthio/fhir-r4/clients'
import type { FhirResourceWithId, LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr } from 'effect'

import * as RecordWithCandidates from './record-with-candidates.ts'

/** One external reference beside the server records found for its target, best grade first. */
type Entry = readonly [
  externalReference: LogicalReference.Type,
  candidates: readonly ResourceMatch.Candidate[],
]

/** The candidates of each external reference of an import, in the references' order. */
type Type = readonly Entry[]

/** The external reference candidates of `entries`: each external reference beside its candidates. */
const fromEntries = (entries: Iterable<Entry>): Type => Arr.fromIterable(entries)

/** Each of `externalReferences` with nothing found for its target. */
const nothingFound = (externalReferences: readonly LogicalReference.Type[]): Type =>
  fromEntries(externalReferences.map((externalReference) => [externalReference, []]))

/**
 * Each external reference beside the server copies of the record it names:
 * its candidates found by identifier.
 */
const serverCopiesOfEach = (
  externalReferenceCandidates: Type
): readonly (readonly [
  externalReference: LogicalReference.Type,
  serverCopies: readonly FhirResourceWithId[],
])[] =>
  externalReferenceCandidates.map(([externalReference, candidates]) => [
    externalReference,
    RecordWithCandidates.foundByIdentifier(candidates),
  ])

export { fromEntries, nothingFound, serverCopiesOfEach }
export type { Entry, Type }
