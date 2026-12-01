/**
 * A contribution: what one incoming record brings to the existing record it
 * merges into.
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import type { HashSet } from 'effect'

/**
 * What one incoming record brings to `existing`, the existing record it
 * merges into. `incomingResource` is the resource it brings, and
 * `fieldsTaken` the top-level fields taken from it. `isEdit` says whether
 * that resource is the reviewer's edit. An edit replaces the existing
 * record's content whole.
 *
 * @remarks
 * The existing record keeps its id and gains the incoming resource's
 * identifiers whatever is taken, so a merge that takes no field still
 * contributes. Its content changes only by the fields taken, or by an edit.
 */
interface Type {
  readonly existing: FhirResourceWithId
  readonly incomingResource: FhirResource
  readonly fieldsTaken: HashSet.HashSet<string>
  readonly isEdit: boolean
}

export type { Type }
