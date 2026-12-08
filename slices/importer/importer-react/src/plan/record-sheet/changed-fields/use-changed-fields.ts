/**
 * Use changed fields: what a record's sheet shows under **Changed
 * fields** while its choice merges into an existing record that differs
 * from it: each field that differs, its two values, and what taking it
 * does.
 *
 * @packageDocumentation
 */
import { Difference, PlanEntry, type RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import {
  type PlanResolution,
  possibleMergesOfRecord,
  type Review,
} from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, HashSet, Option } from 'effect'
import { useMemo } from 'react'

import * as FieldValueText from '../../field-value-text.ts'
import * as MergeDifferences from '../../merge-differences.ts'

/** One field **Changed fields** lists: its two values, and what taking it does. */
interface ChangedField {
  readonly field: string
  /** Its value in the existing record (`FieldValueText.differenceTextsOf`). */
  readonly existing: Option.Option<FieldValueText.FieldText>
  /** Its value in the import (`FieldValueText.differenceTextsOf`). */
  readonly incoming: Option.Option<FieldValueText.FieldText>
  /** Whether its values are shown in mono (`FieldValueText.isMonospaced`). */
  readonly isMonospaced: boolean
  /** Whether the merge takes it. */
  readonly isTaken: boolean
  /** Whether the merge takes it over a value the existing record holds (`Difference` `Overwrites`). */
  readonly isOverwritten: boolean
  /** The record's choice with the field taken when it is not, and not when it is (`MergeDifferences.mergeTogglingField`). */
  readonly toggled: RecordChoice.Type
}

/** What **Changed fields** shows: how many fields the merge takes of how many differ, and each field. */
interface ChangedFieldsSection {
  readonly takenShare: MergeDifferences.TakenShare
  readonly fields: Arr.NonEmptyReadonlyArray<ChangedField>
}

/**
 * What **Changed fields** shows of `resolved`'s record, read off `review`:
 * each field the existing record its choice merges into differs on
 * (`MergeDifferences.chosenMergeWithDifferencesOf`), its values read at
 * the review's instant. `None`, and no section, unless its choice merges
 * into one of its possible merges that differs on something.
 */
const changedFieldsOf = (
  review: Pick<Review, 'readAt' | 'possibleMerges'>,
  resolved: PlanResolution.ResolvedRecord
): Option.Option<ChangedFieldsSection> => {
  const { entry } = resolved
  const incoming = PlanEntry.reviewedResourceOf(entry)
  return Option.map(
    MergeDifferences.chosenMergeWithDifferencesOf(
      possibleMergesOfRecord(review.possibleMerges, entry.record.key),
      PlanEntry.effectiveChoice(entry)
    ),
    ({ possibleMerge, fieldsTaken, differences }): ChangedFieldsSection => ({
      takenShare: MergeDifferences.takenShareOf(differences, fieldsTaken),
      fields: Arr.map(differences, (difference): ChangedField => {
        const { field } = difference
        const isTaken = HashSet.has(fieldsTaken, field)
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
          toggled: MergeDifferences.mergeTogglingField(possibleMerge, fieldsTaken, field),
        }
      }),
    })
  )
}

/** {@link changedFieldsOf}, read again only when the review or the record change. */
const useChangedFields = (
  review: Review,
  resolved: PlanResolution.ResolvedRecord
): Option.Option<ChangedFieldsSection> =>
  useMemo(() => changedFieldsOf(review, resolved), [review, resolved])

export { changedFieldsOf, useChangedFields }
export type { ChangedField }
