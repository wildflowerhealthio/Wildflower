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
import type { LogicalReference } from '@wildflowerhealthio/fhir-r4/resources'
import { Array as Arr } from 'effect'

/** One external reference beside the server records found for its target, best grade first. */
type Entry = readonly [
  externalReference: LogicalReference.Type,
  candidates: readonly ResourceMatch.Candidate[],
]

/** The candidates of each external reference of an import, in the references' order. */
type Type = readonly Entry[]

/** The external reference candidates of `entries`: each external reference beside its candidates. */
const fromEntries = (entries: Iterable<Entry>): Type => Arr.fromIterable(entries)

export { fromEntries }
export type { Entry, Type }
