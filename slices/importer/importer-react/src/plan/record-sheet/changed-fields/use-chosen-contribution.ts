/**
 * Use chosen contribution: what the record's chosen merge brings to the
 * record merged into, as its sheet shows it under **Changed fields**: the
 * fields it takes, each field that differs with its two values and what
 * reversing its take does; or, once the record is edited, the rewrite, with
 * each field the edit writes or removes.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import {
  Difference,
  fieldsRemovedBy,
  type RecordChoice,
  RecordReviewed,
  RecordKeyed,
} from '@wildflowerhealthio/importer-core/domain'
import {
  type PlanResolution,
  type PossibleMerge,
  possibleMergesOfRecord,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Data, type DateTime, HashSet, Option } from 'effect'
import { useMemo } from 'react'

import * as MergeDifferences from '../../merge-differences.ts'
import * as FieldValueText from '../../wording/field-value-text.ts'

/** One field **Changed fields** lists: its two values, and whether what is written takes it. */
interface ChangedField {
  readonly field: string
  /** Its value in the record merged into (`FieldValueText.differenceValuesOf`). */
  readonly existing: Option.Option<FieldValueText.ShownValue>
  /** Its value in the import, or in the reviewer's edit (`FieldValueText.differenceValuesOf`). */
  readonly incoming: Option.Option<FieldValueText.ShownValue>
  /** Whether its values are shown in mono (`FieldValueText.isMonospaced`). */
  readonly isMonospaced: boolean
  /** Whether what is written takes the import's value: the merge takes it, or the edit decides it. */
  readonly isTaken: boolean
  /** Whether that value is taken over one the existing record holds (`Difference` `Overwrites`). */
  readonly isOverwritten: boolean
}

/** A field the merge can take or leave: a {@link ChangedField}, and what taking it does. */
interface TakeableField extends ChangedField {
  /** The record's choice with the field taken when it is left, and left when it is taken (`MergeDifferences.mergeReversingTake`). */
  readonly choiceReversingTake: RecordChoice.Type
}

/** A field the reviewer's edit removes: the existing record has a value for it, and the edit none (`fieldsRemovedBy`). */
interface RemovedField {
  readonly field: string
  /** Its value in the existing record, which is not written (`FieldValueText.shownValueOf`). */
  readonly existing: FieldValueText.ShownValue
  /** Whether its value is shown in mono (`FieldValueText.isMonospaced`). */
  readonly isMonospaced: boolean
}

/**
 * One field an edited merge's **Changed fields** lists: one the edit writes
 * a value for that differs from the existing record's (`Written`), or one
 * the existing record holds that the edit removes (`Removed`).
 */
type EditedField = Data.TaggedEnum<{
  Written: ChangedField
  Removed: RemovedField
}>

const EditedField = Data.taggedEnum<EditedField>()

/**
 * The contribution the record's chosen merge makes to the record merged into
 * (core's `Contribution`), as **Changed fields** shows it, by what decides
 * the content written.
 *
 * - `TakenFields`: the merge takes the fields ticked. How many it takes of
 *   how many differ, and each field, which can be taken or left.
 * - `Rewrite`: the reviewer's edit decides the content whole. Each field
 *   the edit writes a value for that differs from the existing record's,
 *   then each field it removes; the fields ticked are kept on the choice,
 *   and take nothing while the edit stands.
 */
type ChosenContribution = Data.TaggedEnum<{
  TakenFields: {
    /** Whether the record merged into is another of the import, saved as new. */
    readonly isIntoImported: boolean
    readonly takenShare: MergeDifferences.TakenShare
    readonly fields: Arr.NonEmptyReadonlyArray<TakeableField>
  }
  Rewrite: {
    /** Whether the record merged into is another of the import, saved as new. */
    readonly isIntoImported: boolean
    readonly fields: Arr.NonEmptyReadonlyArray<EditedField>
  }
}>

const ChosenContribution = Data.taggedEnum<ChosenContribution>()

/**
 * `difference`'s field as **Changed fields** lists it: its values in
 * `possibleMerge`'s existing record and in `incoming`, read at `readAt`,
 * taken when `isTaken`.
 */
const changedFieldOf = (
  readAt: DateTime.DateTime,
  possibleMerge: PossibleMerge,
  incoming: FhirResource,
  isTaken: boolean,
  difference: Difference.Type
): ChangedField => {
  const { field } = difference
  return {
    field,
    ...FieldValueText.differenceValuesOf(
      readAt,
      field,
      possibleMerge.intoWithContributionsApplied,
      incoming
    ),
    isMonospaced: FieldValueText.isMonospaced(field),
    isTaken,
    isOverwritten: isTaken && Difference.is('Overwrites')(difference),
  }
}

/**
 * The `TakenFields` of a record whose choice takes `fieldsTaken` into
 * `possibleMerge`, which differs from `incoming`, the record's resource, by
 * `differences`.
 */
const takenFieldsOf = (
  readAt: DateTime.DateTime,
  incoming: FhirResource,
  { possibleMerge, fieldsTaken, differences }: MergeDifferences.ChosenMerge
): ChosenContribution =>
  ChosenContribution.TakenFields({
    isIntoImported: MergeDifferences.isIntoImported(possibleMerge),
    takenShare: MergeDifferences.takenShareOf(differences, fieldsTaken),
    fields: Arr.map(differences, (difference): TakeableField => ({
      ...changedFieldOf(
        readAt,
        possibleMerge,
        incoming,
        HashSet.has(fieldsTaken, difference.field),
        difference
      ),
      choiceReversingTake: MergeDifferences.mergeReversingTake(
        possibleMerge,
        fieldsTaken,
        difference.field
      ),
    })),
  })

/**
 * The `Rewrite` of a record edited to `edit` whose choice merges into
 * `possibleMerge`: each of its differences (`possibleMerge.differences`,
 * read off the edit), then each field `edit` removes from the existing
 * record (`fieldsRemovedBy`); `None` when the edit differs from it on
 * neither.
 *
 * @throws When a field the edit removes has no value in the existing
 *   record. `fieldsRemovedBy` lists only fields it has a value for, so that
 *   is a defect.
 */
const rewriteOf = (
  readAt: DateTime.DateTime,
  edit: FhirResource,
  possibleMerge: PossibleMerge
): Option.Option<ChosenContribution> => {
  const { intoWithContributionsApplied } = possibleMerge
  const editedFields: readonly EditedField[] = [
    ...possibleMerge.differences.map((difference) =>
      EditedField.Written(changedFieldOf(readAt, possibleMerge, edit, true, difference))
    ),
    ...fieldsRemovedBy(edit, intoWithContributionsApplied).map((field) =>
      EditedField.Removed({
        field,
        existing: Option.getOrThrowWith(
          FieldValueText.shownValueOf(readAt, intoWithContributionsApplied, field),
          () => new Error(`A field an edit removes, ${field}, has no value in the existing record`)
        ),
        isMonospaced: FieldValueText.isMonospaced(field),
      })
    ),
  ]
  return Option.map(Option.liftPredicate(editedFields, Arr.isNonEmptyReadonlyArray), (fields) =>
    ChosenContribution.Rewrite({
      isIntoImported: MergeDifferences.isIntoImported(possibleMerge),
      fields,
    })
  )
}

/**
 * The contribution `resolved`'s record makes by its chosen merge, read off
 * `review`, its values read at the review's instant. Unedited, its choice
 * merges into one of its possible merges that differs on something
 * (`MergeDifferences.chosenMergeWithDifferencesOf`), and it takes fields.
 * Edited, its choice merges into one of its possible merges
 * (`MergeDifferences.possibleMergeChosenBy`) that its edit differs from on
 * a field it writes or one it removes, and it is a rewrite. `None`, and no
 * **Changed fields**, otherwise.
 */
const chosenContributionOf = (
  review: Pick<Review, 'readAt' | 'possibleMerges'>,
  resolved: PlanResolution.ResolvedRecord
): Option.Option<ChosenContribution> => {
  const possibleMerges = possibleMergesOfRecord(review.possibleMerges, RecordKeyed.keyOf(resolved))
  const choice = RecordReviewed.effectiveChoiceOf(resolved)
  return Option.match(RecordReviewed.editIfAny(resolved), {
    onNone: () =>
      Option.map(
        MergeDifferences.chosenMergeWithDifferencesOf(possibleMerges, choice),
        (chosenMerge) =>
          takenFieldsOf(review.readAt, RecordReviewed.reviewedResourceOf(resolved), chosenMerge)
      ),
    onSome: (edit) =>
      Option.flatMap(MergeDifferences.possibleMergeChosenBy(possibleMerges, choice), (chosen) =>
        rewriteOf(review.readAt, edit, chosen)
      ),
  })
}

/** {@link chosenContributionOf}, read again only when the review or the record change. */
const useChosenContribution = (
  review: Review,
  resolved: PlanResolution.ResolvedRecord
): Option.Option<ChosenContribution> =>
  useMemo(() => chosenContributionOf(review, resolved), [review, resolved])

export { chosenContributionOf, useChosenContribution }
export type { ChangedField, ChosenContribution, RemovedField }
