/**
 * Use changed fields: what a record's sheet shows under **Changed
 * fields** while its choice merges into an existing record that differs
 * from it: each field that differs, its two values, and what taking it
 * does, or, once the record is edited, that the edit decides them, with
 * each field the edit writes or removes.
 *
 * @packageDocumentation
 */
import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import {
  Difference,
  fieldsRemovedBy,
  PlanEntry,
  type RecordChoice,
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

/** A field the reviewer's edit removes: the existing record has a value for it, and the edit none (`fieldsRemovedBy`). */
interface RemovedField {
  readonly field: string
  /** Its value in the existing record, which is not written (`FieldValueText.textOf`). */
  readonly existing: FieldValueText.FieldText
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
 * What **Changed fields** shows, by what decides the record's content.
 *
 * - `FieldsTaken`: the merge takes the fields ticked. How many it takes of
 *   how many differ, and each field, which can be taken or left.
 * - `Edit`: the reviewer's edit decides the content whole. Each field the
 *   edit writes a value for that differs from the existing record's, then
 *   each field it removes; the fields ticked are kept on the choice, and
 *   take nothing while the edit stands.
 */
type ChangedFields = Data.TaggedEnum<{
  FieldsTaken: {
    readonly takenShare: MergeDifferences.TakenShare
    readonly fields: Arr.NonEmptyReadonlyArray<TakeableField>
  }
  Edit: { readonly fields: Arr.NonEmptyReadonlyArray<EditedField> }
}>

const ChangedFields = Data.taggedEnum<ChangedFields>()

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
    ...FieldValueText.differenceTextsOf(
      readAt,
      field,
      possibleMerge.existingWithContributionsApplied,
      incoming
    ),
    isMonospaced: FieldValueText.isMonospaced(field),
    isTaken,
    isOverwritten: isTaken && Difference.is('Overwrites')(difference),
  }
}

/**
 * The `FieldsTaken` of a record whose choice takes `fieldsTaken` into
 * `possibleMerge`, which differs from `incoming`, the record's resource, by
 * `differences`.
 */
const fieldsTakenOf = (
  readAt: DateTime.DateTime,
  incoming: FhirResource,
  { possibleMerge, fieldsTaken, differences }: MergeDifferences.ChosenMerge
): ChangedFields =>
  ChangedFields.FieldsTaken({
    takenShare: MergeDifferences.takenShareOf(differences, fieldsTaken),
    fields: Arr.map(differences, (difference): TakeableField => ({
      ...changedFieldOf(
        readAt,
        possibleMerge,
        incoming,
        HashSet.has(fieldsTaken, difference.field),
        difference
      ),
      toggled: MergeDifferences.mergeTogglingField(possibleMerge, fieldsTaken, difference.field),
    })),
  })

/**
 * The `Edit` of a record edited to `edit` whose choice merges into
 * `possibleMerge`: each of its differences (`possibleMerge.differences`,
 * read off the edit), then each field `edit` removes from the existing
 * record (`fieldsRemovedBy`); `None` when the edit differs from it on
 * neither.
 *
 * @throws When a field the edit removes has no value in the existing
 *   record. `fieldsRemovedBy` lists only fields it has a value for, so that
 *   is a defect.
 */
const editOf = (
  readAt: DateTime.DateTime,
  edit: FhirResource,
  possibleMerge: PossibleMerge
): Option.Option<ChangedFields> => {
  const { existingWithContributionsApplied } = possibleMerge
  const editedFields: readonly EditedField[] = [
    ...possibleMerge.differences.map((difference) =>
      EditedField.Written(changedFieldOf(readAt, possibleMerge, edit, true, difference))
    ),
    ...fieldsRemovedBy(edit, existingWithContributionsApplied).map((field) =>
      EditedField.Removed({
        field,
        existing: Option.getOrThrowWith(
          FieldValueText.textOf(readAt, existingWithContributionsApplied, field),
          () => new Error(`A field an edit removes, ${field}, has no value in the existing record`)
        ),
        isMonospaced: FieldValueText.isMonospaced(field),
      })
    ),
  ]
  return Option.map(Option.liftPredicate(editedFields, Arr.isNonEmptyReadonlyArray), (fields) =>
    ChangedFields.Edit({ fields })
  )
}

/**
 * What **Changed fields** shows of `resolved`'s record, read off `review`,
 * its values read at the review's instant. Unedited, its choice merges
 * into one of its possible merges that differs on something
 * (`MergeDifferences.chosenMergeWithDifferencesOf`), and the section is by
 * its fields taken. Edited, its choice merges into one of its possible
 * merges (`MergeDifferences.possibleMergeChosenBy`) that its edit differs
 * from on a field it writes or one it removes, and the section is by its
 * edit. `None`, and no section, otherwise.
 */
const changedFieldsOf = (
  review: Pick<Review, 'readAt' | 'possibleMerges'>,
  resolved: PlanResolution.ResolvedRecord
): Option.Option<ChangedFields> => {
  const { entry } = resolved
  const possibleMerges = possibleMergesOfRecord(review.possibleMerges, entry.record.key)
  const choice = PlanEntry.effectiveChoice(entry)
  return Option.match(entry.edit, {
    onNone: () =>
      Option.map(
        MergeDifferences.chosenMergeWithDifferencesOf(possibleMerges, choice),
        (chosenMerge) =>
          fieldsTakenOf(review.readAt, PlanEntry.reviewedResourceOf(entry), chosenMerge)
      ),
    onSome: (edit) =>
      Option.flatMap(MergeDifferences.possibleMergeChosenBy(possibleMerges, choice), (chosen) =>
        editOf(review.readAt, edit, chosen)
      ),
  })
}

/** {@link changedFieldsOf}, read again only when the review or the record change. */
const useChangedFields = (
  review: Review,
  resolved: PlanResolution.ResolvedRecord
): Option.Option<ChangedFields> =>
  useMemo(() => changedFieldsOf(review, resolved), [review, resolved])

export { changedFieldsOf, useChangedFields }
export type { ChangedField, ChangedFields, EditedField, RemovedField, TakeableField }
