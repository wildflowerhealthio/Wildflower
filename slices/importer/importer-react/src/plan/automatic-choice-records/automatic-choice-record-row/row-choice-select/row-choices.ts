/**
 * Row choices: what a row of Decided automatically offers its record, in
 * order, each with the choice picking it makes, and which one its record's
 * choice is.
 *
 * @packageDocumentation
 */
import { sameStoredResource } from '@wildflowerhealthio/fhir-r4/resources'
import { PlanEntry, RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import type { PossibleMerge } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'

import * as MergeDifferences from '../../../merge-differences.ts'
import { DONT_ADD_LABEL, SAVE_AS_NEW_LABEL, useRecordLabel } from '../../../wording/plan-text.ts'
import type * as AutomaticChoiceRecordRows from '../automatic-choice-record-rows.ts'

/**
 * The colour a row's choice wears while it is picked: `success` for a merge
 * that updates an existing record, `neutral` for one that only links to it,
 * `accent` for save as new, `muted` for don't add.
 */
type Tone = 'accent' | 'success' | 'neutral' | 'muted'

/** One choice a row offers: its label, its tone, and the record choice picking it makes. */
interface RowChoice {
  readonly label: string
  readonly tone: Tone
  readonly choice: RecordChoice.Type
}

/** A choice that merges into an existing record. */
type Merge = Extract<RecordChoice.Type, { readonly _tag: 'MergeIntoExistingRecord' }>

/** Whether `merge` merges into `possibleMerge`'s existing record. */
const mergesInto = (merge: Merge, possibleMerge: PossibleMerge): boolean =>
  sameStoredResource(possibleMerge.existing, merge.existing)

/** The merge `entry`'s choice is, when it merges into an existing record. */
const effectiveMergeOf = (entry: PlanEntry.Type): Option.Option<Merge> =>
  Option.filter(PlanEntry.effectiveChoice(entry), RecordChoice.is('MergeIntoExistingRecord'))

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
 * The choices `row` offers, in order. First comes one per possible merge,
 * "Use Tyra Banks", with ", updated" when the merge it stands for
 * {@link updates} the existing record. Then save as new, then don't add.
 *
 * @remarks
 * A possible merge's choice stands for the record's own merge when that
 * merges into it. Otherwise it stands for the merge picking it makes, which
 * takes the fields that fill a gap among its current differences
 * (`RecordChoice.mergeFillingGaps`).
 */
const choicesOf = (row: AutomaticChoiceRecordRows.Row): readonly RowChoice[] => {
  const ownMerge = effectiveMergeOf(row.entry)
  return [
    ...row.possibleMerges.map(({ possibleMerge, title }): RowChoice => {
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
        label: useRecordLabel({ title, updates: isUpdate }),
        tone: isUpdate ? 'success' : 'neutral',
        choice,
      }
    }),
    { label: SAVE_AS_NEW_LABEL, tone: 'accent', choice: RecordChoice.SaveAsNewRecord() },
    { label: DONT_ADD_LABEL, tone: 'muted', choice: RecordChoice.DontAdd() },
  ]
}

/**
 * Whether `effectiveChoice` is `rowChoice`: a merge is the choice that
 * merges into the same existing record, save as new and don't add are their
 * own.
 */
const isRowChoice = (effectiveChoice: RecordChoice.Type, rowChoice: RowChoice): boolean =>
  RecordChoice.is('MergeIntoExistingRecord')(effectiveChoice) &&
  RecordChoice.is('MergeIntoExistingRecord')(rowChoice.choice)
    ? sameStoredResource(effectiveChoice.existing, rowChoice.choice.existing)
    : effectiveChoice._tag === rowChoice.choice._tag

/**
 * Where among `choices` the choice of `entry` is. `None` when it has no
 * choice, or merges into an existing record none of `choices` merges into.
 */
const selectedIndexOf = (
  entry: PlanEntry.Type,
  choices: readonly RowChoice[]
): Option.Option<number> =>
  Option.flatMap(PlanEntry.effectiveChoice(entry), (effectiveChoice) =>
    Arr.findFirstIndex(choices, (rowChoice) => isRowChoice(effectiveChoice, rowChoice))
  )

export { choicesOf, selectedIndexOf }
export type { RowChoice, Tone }
