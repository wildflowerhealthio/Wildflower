/**
 * A contribution: what one incoming record brings to the existing record it
 * merges into.
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { type HashSet, Option, pipe } from 'effect'

import { PlanEntry, RecordChoice } from '../domain/index.ts'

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

/**
 * What `entry`'s record contributes, bringing `incomingResource`. It
 * contributes only when the entry's effective choice
 * (`PlanEntry.effectiveChoice`) merges it into an existing record. The
 * contribution takes the fields the choice takes. When `entry` is edited,
 * the edit replaces the existing record's content whole. `None` when the
 * choice is not a merge, or there is no choice.
 */
const fromEntryIfMerge = (
  entry: PlanEntry.Type,
  incomingResource: FhirResource
): Option.Option<Type> =>
  pipe(
    PlanEntry.effectiveChoice(entry),
    Option.filter(RecordChoice.is('MergeIntoExistingRecord')),
    Option.map(({ existing, fieldsTaken }) => ({
      existing,
      incomingResource,
      fieldsTaken,
      isEdit: Option.isSome(entry.edit),
    }))
  )

export { fromEntryIfMerge }
export type { Type }
