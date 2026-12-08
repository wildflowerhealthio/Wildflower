/**
 * Row options: what a row of Decided automatically offers its record, in
 * order, each with the choice picking it makes, and which one its record's
 * choice is.
 *
 * @packageDocumentation
 */
import { sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { PlanEntry, RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { type PossibleMerge } from '@wildflowerhealthio/importer-core/review'
import type { RecordRowTone } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, Match, Option } from 'effect'

import * as MergeDifferences from '../../merge-differences.ts'
import { DONT_ADD_LABEL, SAVE_AS_NEW_LABEL, useRecordLabel } from '../../wording/plan-text.ts'
import type * as AutomaticChoiceRecordRows from './automatic-choice-record-rows.ts'

/** An option's value in the row's `<select>`: an existing record by its place among the possible merges, or a choice of no existing record. */
type RowOptionValue = `existing-${number}` | 'save-as-new' | 'dont-add'

/** One option of a row: its value, its label, its tone, and the choice picking it makes. */
interface RowOption {
  readonly value: RowOptionValue
  readonly label: string
  readonly tone: RecordRowTone
  readonly choice: RecordChoice.Type
}

/** The value of the option of the possible merge at `index`. */
const existingValue = (index: number): RowOptionValue => `existing-${index}`

/** A choice that merges into an existing record. */
type Merge = Extract<RecordChoice.Type, { readonly _tag: 'MergeIntoExistingRecord' }>

/** Whether `merge` merges into `possibleMerge`'s existing record. */
const mergesInto = (merge: Merge, possibleMerge: PossibleMerge): boolean =>
  sameStoredResource(possibleMerge.existing, merge.existing)

/** The merge `entry`'s choice is, when it merges into an existing record. */
const effectiveMergeOf = (entry: PlanEntry.Type): Option.Option<Merge> =>
  Option.filter(PlanEntry.effectiveChoice(entry), RecordChoice.is('MergeIntoExistingRecord'))

/**
 * The value of the option `entry`'s choice selects. A merge selects the
 * option of the possible merge it merges into. Save as new and don't add
 * select their own options. `None` when it has no choice, or merges into none of
 * `possibleMerges`.
 */
const selectedValueOf = (
  entry: PlanEntry.Type,
  possibleMerges: readonly PossibleMerge[]
): Option.Option<RowOptionValue> =>
  Option.flatMap(PlanEntry.effectiveChoice(entry), (choice) =>
    Match.value(choice).pipe(
      Match.tagsExhaustive({
        MergeIntoExistingRecord: (merge) =>
          Option.map(
            Arr.findFirstIndex(possibleMerges, (possibleMerge) => mergesInto(merge, possibleMerge)),
            existingValue
          ),
        SaveAsNewRecord: (): Option.Option<RowOptionValue> => Option.some('save-as-new'),
        DontAdd: (): Option.Option<RowOptionValue> => Option.some('dont-add'),
      })
    )
  )

/**
 * Whether `choice` updates `possibleMerge`: it merges into it and takes at
 * least one of its current differences (`MergeDifferences.takenAmong`).
 */
const updates = (choice: RecordChoice.Type, possibleMerge: PossibleMerge): boolean =>
  Option.exists(
    MergeDifferences.fieldsTakenInto(Option.some(choice), possibleMerge.existing),
    (fieldsTaken) => MergeDifferences.takenAmong(possibleMerge.differences, fieldsTaken) > 0
  )

/**
 * The options of `row`, in order. First comes one per possible merge, "Use
 * Tyra Banks", with ", updated" when the merge it stands for
 * {@link updates} the existing record. Then save as new, then don't add.
 *
 * @remarks
 * A possible merge's option stands for the record's own merge when that
 * merges into it. Otherwise it stands for the merge picking it makes, which
 * takes the fields that fill a gap among its current differences
 * (`RecordChoice.mergeFillingGaps`).
 * The tones are the choice's: save as new is `accent`, a merge that updates
 * `success`, a merge that only links `neutral`, don't add `muted`.
 */
const rowOptionsOf = (row: AutomaticChoiceRecordRows.Row): readonly RowOption[] => {
  const ownMerge = effectiveMergeOf(row.entry)
  return [
    ...row.possibleMerges.map(({ possibleMerge, title }, index): RowOption => {
      const choice = RecordChoice.mergeFillingGaps(
        possibleMerge.existing,
        possibleMerge.differences
      )
      const standsFor = Option.getOrElse(
        Option.filter(ownMerge, (own) => mergesInto(own, possibleMerge)),
        (): RecordChoice.Type => choice
      )
      const isUpdate = updates(standsFor, possibleMerge)
      return {
        value: existingValue(index),
        label: useRecordLabel({ title, updates: isUpdate }),
        tone: isUpdate ? 'success' : 'neutral',
        choice,
      }
    }),
    {
      value: 'save-as-new',
      label: SAVE_AS_NEW_LABEL,
      tone: 'accent',
      choice: RecordChoice.SaveAsNewRecord(),
    },
    { value: 'dont-add', label: DONT_ADD_LABEL, tone: 'muted', choice: RecordChoice.DontAdd() },
  ]
}

export { rowOptionsOf, selectedValueOf }
export type { RowOption, RowOptionValue }
