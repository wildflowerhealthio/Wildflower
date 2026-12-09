/**
 * A contribution: what one incoming record brings to the existing record it
 * merges into.
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { type Data, type HashSet, Option, pipe } from 'effect'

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

/** A choice that merges a record into an existing record. */
type MergeChoice = Data.TaggedEnum.Value<RecordChoice.Type, 'MergeIntoExistingRecord'>

/**
 * What `entry`'s record contributes by `merge`, bringing
 * `incomingResource`: for a caller that has already read that the entry's
 * effective choice is `merge`. The contribution goes to the existing record
 * `merge` names and takes the fields it takes. When `entry` is edited, the
 * edit replaces the existing record's content whole.
 */
const fromMerge = (
  entry: PlanEntry.Type,
  merge: MergeChoice,
  incomingResource: FhirResource
): Type => ({
  existing: merge.existing,
  incomingResource,
  fieldsTaken: merge.fieldsTaken,
  isEdit: Option.isSome(entry.edit),
})

/**
 * What `entry`'s record contributes, bringing `incomingResource`
 * ({@link fromMerge}). It contributes only when the entry's effective
 * choice (`PlanEntry.effectiveChoice`) merges it into an existing record.
 * `None` when the choice is not a merge, or there is no choice.
 */
const fromEntryIfMerge = (
  entry: PlanEntry.Type,
  incomingResource: FhirResource
): Option.Option<Type> =>
  pipe(
    PlanEntry.effectiveChoice(entry),
    Option.filter(RecordChoice.is('MergeIntoExistingRecord')),
    Option.map((merge) => fromMerge(entry, merge, incomingResource))
  )

export { fromEntryIfMerge, fromMerge }
export type { MergeChoice, Type }
