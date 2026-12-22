/**
 * Row choices: what a row of Decided automatically offers its record, in
 * order, each with the choice picking it makes, and which one its record's
 * choice is.
 *
 * @packageDocumentation
 */
import { RecordChoice, RecordReviewed } from '@wildflowerhealthio/importer-core/domain'
import {
  isMergeInto,
  mergeFillingGaps,
  type PossibleMerge,
} from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, Option } from 'effect'

import * as MergeDifferences from '../../../merge-differences.ts'
import {
  DONT_ADD_LABEL,
  mergeIntoImportedOptionLabel,
  SAVE_AS_NEW_LABEL,
  useRecordLabel,
} from '../../../wording/plan-text.ts'
import type * as AutomaticChoiceRecordRows from '../automatic-choice-record-rows.ts'

/**
 * The colour a row's choice wears while it is picked: `success` for a merge
 * that updates a record, `neutral` for one that only links to it,
 * `accent` for save as new, `muted` for don't add.
 */
type Tone = 'accent' | 'success' | 'neutral' | 'muted'

/** One choice a row offers: its label, its tone, and the record choice picking it makes. */
interface RowChoice {
  readonly label: string
  readonly tone: Tone
  readonly choice: RecordChoice.Type
}

/**
 * Whether `choice` updates `possibleMerge`: it merges into it and takes at
 * least one of its current differences (`MergeDifferences.takenAmong`).
 */
const updates = (choice: RecordChoice.Type, possibleMerge: PossibleMerge): boolean =>
  Option.exists(
    MergeDifferences.fieldsTakenInto(Option.some(choice), possibleMerge),
    (fieldsTaken) => MergeDifferences.takenAmong(possibleMerge.differences, fieldsTaken) > 0
  )

/**
 * The choices `row` offers, in order. First comes one per possible merge,
 * "Use Tyra Banks", with ", updated" when the merge it stands for
 * {@link updates} the existing record, or "Merge into Tyra Banks" for
 * another record of the import. Then save as new, then don't add.
 *
 * @remarks
 * A possible merge's choice stands for the record's own merge when that
 * merges into it. Otherwise it stands for the merge picking it makes, which
 * takes the fields that fill a gap among its current differences
 * (`mergeFillingGaps`).
 */
const choicesOf = (row: AutomaticChoiceRecordRows.Row): readonly RowChoice[] => {
  const ownMerge = RecordReviewed.effectiveChoiceIfMerge(row)
  return [
    ...row.possibleMerges.map(({ possibleMerge, title }): RowChoice => {
      const choice = mergeFillingGaps(possibleMerge)
      const standsFor = Option.getOrElse(
        Option.filter(ownMerge, (own) => isMergeInto(own, possibleMerge)),
        (): RecordChoice.Type => choice
      )
      const isUpdate = updates(standsFor, possibleMerge)
      return {
        label: MergeDifferences.isIntoImported(possibleMerge)
          ? mergeIntoImportedOptionLabel(title)
          : useRecordLabel({ title, updates: isUpdate }),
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
 * merges into the same record, save as new and don't add are their
 * own.
 */
const isRowChoice = (effectiveChoice: RecordChoice.Type, rowChoice: RowChoice): boolean =>
  RecordChoice.isMerge(effectiveChoice) && RecordChoice.isMerge(rowChoice.choice)
    ? RecordChoice.mergesIntoSameRecord(effectiveChoice, rowChoice.choice)
    : effectiveChoice._tag === rowChoice.choice._tag

/**
 * Where among `choices` the effective choice of `record` is. `None` when it
 * has no choice, or merges into a record none of `choices` merges into: an
 * incoming record no longer saved as new is one.
 */
const selectedIndexOf = (
  record: RecordReviewed.Type,
  choices: readonly RowChoice[]
): Option.Option<number> =>
  Option.flatMap(RecordReviewed.effectiveChoiceOf(record), (effectiveChoice) =>
    Arr.findFirstIndex(choices, (rowChoice) => isRowChoice(effectiveChoice, rowChoice))
  )

export { choicesOf, selectedIndexOf }
export type { Tone }
