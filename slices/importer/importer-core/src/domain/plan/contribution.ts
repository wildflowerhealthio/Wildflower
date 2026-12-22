/**
 * A contribution: what one incoming record brings to the record it merges
 * into.
 *
 * @packageDocumentation
 */
import type { FhirResource, FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import { Data, type HashSet } from 'effect'

import type * as RecordChoice from './record-choice.ts'
import * as RecordReviewed from './record-reviewed.ts'

/**
 * What one incoming record brings to `into`, the record merged into, by what
 * decides the content written:
 *
 * - `TakenFields`: the merge takes `fieldsTaken`, top-level fields of
 *   `incomingResource`, the record's resource, over those of `into`.
 * - `Rewrite`: `edit`, the reviewer's edit of the record, replaces the
 *   content of `into` whole. The fields the choice takes are kept
 *   on the choice, and take nothing while the edit stands.
 *
 * @remarks
 * `into` keeps its id and gains the identifiers of the
 * resource brought ({@link resourceOf}) whatever is taken, so a merge that
 * takes no field still contributes. Its content changes only by the fields
 * taken, or by a rewrite.
 */
type Type = Data.TaggedEnum<{
  TakenFields: {
    readonly into: FhirResourceWithId
    readonly incomingResource: FhirResource
    readonly fieldsTaken: HashSet.HashSet<string>
  }
  Rewrite: {
    readonly into: FhirResourceWithId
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

/**
 * What `entry`'s record contributes to `into` by `merge`, bringing
 * `incomingResource`: for a caller that has already read that the entry's
 * effective choice is `merge`, and which record it goes into
 * (`ImportPlan.recordMergedIntoOf`). When `entry` is edited it is a
 * `Rewrite` by `incomingResource`, the edit; else it takes the fields
 * `merge` takes.
 */
const fromMerge = (
  entry: RecordReviewed.Type,
  merge: RecordChoice.Merge,
  into: FhirResourceWithId,
  incomingResource: FhirResource
): Type =>
  RecordReviewed.isEdited(entry)
    ? Rewrite({ into, edit: incomingResource })
    : TakenFields({ into, incomingResource, fieldsTaken: merge.fieldsTaken })

export { fromMerge, is, match, resourceOf, Rewrite, TakenFields }
export type { Type }
