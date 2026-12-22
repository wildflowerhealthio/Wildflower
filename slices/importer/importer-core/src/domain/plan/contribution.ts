/**
 * A contribution: what one incoming record brings to the existing record it
 * merges into.
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, type HashSet, Option } from 'effect'

import type * as RecordChoice from './record-choice.ts'
import * as RecordReviewed from './record-reviewed.ts'

/**
 * SKETCH (#1470). `existing` is renamed `into`, "the record merged into": a
 * server record, or a record this import saves as new, as its resource under
 * its id if saved as new (`PlanEntry.idIfSavedAsNew`). Both are a
 * `FhirResourceWithId`, which is all a merge sequence reads. The same rename
 * runs through `MergeSequence`, `MergeSequencesByExistingRecord`,
 * `ExistingWrites` and `PossibleMerge`. {@link fromMerge} is handed the
 * record merged into (`ImportPlan.recordMergedIntoOf`), since a choice that
 * holds a key can't say it.
 *
 * What one incoming record brings to `existing`, the existing record it
 * merges into, by what decides the content written:
 *
 * - `TakenFields`: the merge takes `fieldsTaken`, top-level fields of
 *   `incomingResource`, the record's resource, over the existing record's.
 * - `Rewrite`: `edit`, the reviewer's edit of the record, replaces the
 *   existing record's content whole. The fields the choice takes are kept
 *   on the choice, and take nothing while the edit stands.
 *
 * @remarks
 * The existing record keeps its id and gains the identifiers of the
 * resource brought ({@link resourceOf}) whatever is taken, so a merge that
 * takes no field still contributes. Its content changes only by the fields
 * taken, or by a rewrite.
 */
type Type = Data.TaggedEnum<{
  TakenFields: {
    readonly existing: FhirResourceWithId
    readonly incomingResource: FhirResource
    readonly fieldsTaken: HashSet.HashSet<string>
  }
  Rewrite: {
    readonly existing: FhirResourceWithId
    readonly edit: FhirResource
  }
}>

const { $is: is, $match: match, TakenFields, Rewrite } = Data.taggedEnum<Type>()

/** The resource `contribution` brings: the record's resource for `TakenFields`, the edit for a `Rewrite`. */
const resourceOf = (contribution: Type): FhirResource =>
  match(contribution, {
    TakenFields: ({ incomingResource }) => incomingResource,
    Rewrite: ({ edit }) => edit,
  })

/** A choice that merges a record into an existing record. */
type MergeChoice = Data.TaggedEnum.Value<RecordChoice.Type, 'MergeIntoExistingRecord'>

/**
 * What `entry`'s record contributes by `merge`, bringing
 * `incomingResource`: for a caller that has already read that the entry's
 * effective choice is `merge`. The contribution goes to the existing record
 * `merge` names. When `entry` is edited it is a `Rewrite` by
 * `incomingResource`, the edit; else it takes the fields `merge` takes.
 */
const fromMerge = (
  entry: RecordReviewed.Type,
  merge: MergeChoice,
  incomingResource: FhirResource
): Type =>
  RecordReviewed.isEdited(entry)
    ? Rewrite({ existing: merge.existing, edit: incomingResource })
    : TakenFields({
        existing: merge.existing,
        incomingResource,
        fieldsTaken: merge.fieldsTaken,
      })

/**
 * What `entry`'s record contributes, bringing `incomingResource`
 * ({@link fromMerge}). It contributes only when the entry's effective
 * choice merges it into an existing record
 * (`RecordReviewed.effectiveChoiceIfMerge`). `None` when the choice is not a
 * merge, or there is no choice.
 */
const fromEntryIfMerge = (
  entry: RecordReviewed.Type,
  incomingResource: FhirResource
): Option.Option<Type> =>
  Option.map(RecordReviewed.effectiveChoiceIfMerge(entry), (merge) =>
    fromMerge(entry, merge, incomingResource)
  )

export { fromEntryIfMerge, fromMerge, is, match, resourceOf, Rewrite, TakenFields }
export type { MergeChoice, Type }
