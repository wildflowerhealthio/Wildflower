/**
 * Use changed fields: what a record's sheet shows under **Changed
 * fields** while its choice merges into an existing record that differs
 * from it: each field that differs, its two values, and what taking it
 * does, or, once the record is edited, that the edit decides them.
 *
 * @packageDocumentation
 */
import { Difference, PlanEntry, type RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import {
  type PlanResolution,
  possibleMergesOfRecord,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Data, HashSet, Option } from 'effect'
import { useMemo } from 'react'

import * as MergeDifferences from '../../merge-differences.ts'
import * as FieldValueText from '../../wording/field-value-text.ts'

/** One field **Changed fields** lists: its two values, and whether what is written takes it. */
interface ChangedField {
  readonly field: string
  /** Its value in the existing record (`FieldValueText.differenceTextsOf`). */
  readonly existing: Option.Option<FieldValueText.FieldText>
  /** Its value in the import, or in the reviewer's edit (`FieldValueText.differenceTextsOf`). */
  readonly incoming: Option.Option<FieldValueText.FieldText>
  /** Whether its values are shown in mono (`FieldValueText.isMonospaced`). */
  readonly isMonospaced: boolean
  /** Whether what is written takes the import's value: the merge takes it, or the edit decides it. */
  readonly isTaken: boolean
  /** Whether that value is taken over one the existing record holds (`Difference` `Overwrites`). */
  readonly isOverwritten: boolean
}

/** A field the merge can take or leave: a {@link ChangedField}, and what taking it does. */
interface TakeableField extends ChangedField {
  /** The record's choice with the field taken when it is not, and not when it is (`MergeDifferences.mergeTogglingField`). */
  readonly toggled: RecordChoice.Type
}

/**
 * What **Changed fields** shows, by what decides the record's content.
 *
 * - `FieldsTaken`: the merge takes the fields ticked. How many it takes of
 *   how many differ, and each field, which can be taken or left.
 * - `Edit`: the reviewer's edit decides the content whole. Each field the
 *   edit differs from the existing record on, its value the one written;
 *   the fields ticked are kept on the choice, and take nothing while the
 *   edit stands.
 */
type ChangedFields = Data.TaggedEnum<{
  FieldsTaken: {
    readonly takenShare: MergeDifferences.TakenShare
    readonly fields: Arr.NonEmptyReadonlyArray<TakeableField>
  }
  Edit: { readonly fields: Arr.NonEmptyReadonlyArray<ChangedField> }
}>

const ChangedFields = Data.taggedEnum<ChangedFields>()

/**
 * What **Changed fields** shows of `resolved`'s record, read off `review`:
 * each field the existing record its choice merges into differs on
 * (`MergeDifferences.chosenMergeWithDifferencesOf`), its values read at
 * the review's instant; by its fields taken, or by its edit when it has
 * one. `None`, and no section, unless its choice merges into one of its
 * possible merges that differs on something.
 */
const changedFieldsOf = (
  review: Pick<Review, 'readAt' | 'possibleMerges'>,
  resolved: PlanResolution.ResolvedRecord
): Option.Option<ChangedFields> => {
  const { entry } = resolved
  const incoming = PlanEntry.reviewedResourceOf(entry)
  const isEdited = Option.isSome(entry.edit)
  return Option.map(
    MergeDifferences.chosenMergeWithDifferencesOf(
      possibleMergesOfRecord(review.possibleMerges, entry.record.key),
      PlanEntry.effectiveChoice(entry)
    ),
    ({ possibleMerge, fieldsTaken, differences }): ChangedFields => {
      /** `difference`'s field as **Changed fields** lists it, taken when the edit decides it or the merge takes it. */
      const changedFieldOf = (difference: Difference.Type): ChangedField => {
        const { field } = difference
        const isTaken = isEdited || HashSet.has(fieldsTaken, field)
        return {
          field,
          ...FieldValueText.differenceTextsOf(
            review.readAt,
            field,
            possibleMerge.existingWithContributionsApplied,
            incoming
          ),
          isMonospaced: FieldValueText.isMonospaced(field),
          isTaken,
          isOverwritten: isTaken && Difference.is('Overwrites')(difference),
        }
      }
      return isEdited
        ? ChangedFields.Edit({ fields: Arr.map(differences, changedFieldOf) })
        : ChangedFields.FieldsTaken({
            takenShare: MergeDifferences.takenShareOf(differences, fieldsTaken),
            fields: Arr.map(differences, (difference): TakeableField => ({
              ...changedFieldOf(difference),
              toggled: MergeDifferences.mergeTogglingField(
                possibleMerge,
                fieldsTaken,
                difference.field
              ),
            })),
          })
    }
  )
}

/** {@link changedFieldsOf}, read again only when the review or the record change. */
const useChangedFields = (
  review: Review,
  resolved: PlanResolution.ResolvedRecord
): Option.Option<ChangedFields> =>
  useMemo(() => changedFieldsOf(review, resolved), [review, resolved])

export { changedFieldsOf, useChangedFields }
export type { ChangedField, ChangedFields, TakeableField }
