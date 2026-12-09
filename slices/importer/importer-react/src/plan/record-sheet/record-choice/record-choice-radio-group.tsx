import { PlanEntry, RecordChoice, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { type PossibleMerge } from '@wildflowerhealthio/importer-core/review'
import { Array as Arr, type DateTime, Option } from 'effect'
import { type JSX, useId } from 'react'

import { ChoiceChangeConfirm, useChoiceChangeConfirm } from '../../choice-change-confirm/index.ts'
import * as ExistingRecordQuery from '../../existing-picker/existing-record-query.ts'
import { useImportActions } from '../../import-actions-context.ts'
import * as MergeDifferences from '../../merge-differences.ts'
import {
  DONT_ADD_LABEL,
  dontAddConsequence,
  ON_IMPORT_HEADING,
  SAVE_AS_NEW_LABEL,
  saveAsNewConsequence,
} from '../../wording/plan-text.ts'
import { ChoiceOption } from './choice-option.tsx'
import { ChooseExistingRecordOption } from './choose-existing-record-option.tsx'
import { MergeIntoThisExistingOption } from './merge-into-this-existing-option.tsx'
import styles from './record-choice-radio-group.module.css'

/** What {@link RecordChoiceRadioGroup} shows and does. */
interface RecordChoiceRadioGroupProps {
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.DateTime
  /** The entry of the record chosen for. */
  readonly entry: PlanEntry.Type
  /** The record's title in a sentence, which its referrers show it by. */
  readonly title: string
  /** How many records of the import reference it. */
  readonly referrers: number
  /** The existing records it could merge into, with what merging into each would change. */
  readonly possibleMerges: readonly PossibleMerge[]
  /** Why the record is suggested what it is, said under the option its suggestion chose. */
  readonly suggestionReason: string
  /** Whether the write is in flight: no choice can be made until it settles. */
  readonly writeInFlight: boolean
  /** Called with the record's own key: opens the existing-record picker the sheet shows. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
}

/** A record choice's tag: which of the three options it is. */
type ChoiceTag = RecordChoice.Type['_tag']

/**
 * What the import does with one record, in its sheet: one radio group,
 * "On import", of use this existing record, save as a new record and don't
 * add, each with what choosing it does. The option the record's suggestion
 * chose carries a Suggested chip and why. A choice that moves where an
 * edited record's edit starts asks first, since it removes the edit
 * (`PlanEntry.withChoice`, `ChoiceChangeConfirm`).
 *
 * @remarks
 * "Use this existing record" is offered when the record has an existing
 * record (`MergeIntoThisExistingOption`), or is of a type an existing-record
 * query can be made for (`ExistingRecordQuery.queriableResourceTypeOf`),
 * which alone decides whether the choice links into the picker
 * (`ChooseExistingRecordOption` while it has none). The existing record it
 * uses is the one the record's choice merges into, else the one its
 * suggestion merges into, else the first of its possible merges. It
 * carries the Suggested chip only while that record is the suggestion's.
 *
 * For a type no existing-record query can be made for, the choice shows
 * the one existing record and cannot change it; the row's select can.
 */
const RecordChoiceRadioGroup = ({
  now,
  entry,
  title,
  referrers,
  possibleMerges,
  suggestionReason,
  writeInFlight,
  openExistingRecordPicker,
}: RecordChoiceRadioGroupProps): JSX.Element => {
  const { makeChoice } = useImportActions()
  const { changeAskingIfEditsRemoved, choiceChangeConfirm } = useChoiceChangeConfirm('Record')
  const radioName = useId()
  const { key } = entry.record
  const choice = PlanEntry.effectiveChoice(entry)
  const isChosen = (tag: ChoiceTag): boolean => Option.exists(choice, RecordChoice.is(tag))
  const suggestionReasonIfSuggested = (tag: ChoiceTag): Option.Option<string> =>
    Option.exists(entry.suggestion.choice, RecordChoice.is(tag))
      ? Option.some(suggestionReason)
      : Option.none()
  const isQueriable = Option.isSome(ExistingRecordQuery.queriableResourceTypeOf(entry.record))
  const suggestedMerge = MergeDifferences.possibleMergeChosenBy(
    possibleMerges,
    entry.suggestion.choice
  )
  const existingToUse = MergeDifferences.possibleMergeChosenBy(possibleMerges, choice).pipe(
    Option.orElse(() => suggestedMerge),
    Option.orElse(() => Arr.head(possibleMerges))
  )
  const handleChoose = (chosen: RecordChoice.Type): void => {
    changeAskingIfEditsRemoved(
      PlanEntry.editsRemovedBy([entry], (unchosen) => PlanEntry.withChoice(unchosen, chosen)),
      () => {
        makeChoice([key], chosen)
      }
    )
  }
  const handleOpenExistingRecordPicker = (): void => {
    openExistingRecordPicker(key)
  }
  return (
    <fieldset disabled={writeInFlight} className={styles['record-choice-radio-group']}>
      <div
        role="radiogroup"
        aria-label={ON_IMPORT_HEADING}
        className={styles['record-choice-radio-group__options']}
      >
        {existingToUse.pipe(
          Option.map((possibleMerge) => (
            <MergeIntoThisExistingOption
              key="use-existing"
              name={radioName}
              now={now}
              possibleMerge={possibleMerge}
              choice={choice}
              referrers={referrers}
              suggestionReason={
                Option.contains(suggestedMerge, possibleMerge)
                  ? Option.some(suggestionReason)
                  : Option.none()
              }
              isQueriable={isQueriable}
              onChoose={handleChoose}
              onOpenExistingRecordPicker={handleOpenExistingRecordPicker}
            />
          )),
          Option.orElse(() =>
            isQueriable
              ? Option.some(
                  <ChooseExistingRecordOption
                    key="use-existing"
                    name={radioName}
                    referrers={referrers}
                    onOpenExistingRecordPicker={handleOpenExistingRecordPicker}
                  />
                )
              : Option.none()
          ),
          Option.getOrNull
        )}
        <ChoiceOption
          name={radioName}
          value="SaveAsNewRecord"
          label={SAVE_AS_NEW_LABEL}
          consequence={saveAsNewConsequence(referrers)}
          checked={isChosen('SaveAsNewRecord')}
          suggestionReason={suggestionReasonIfSuggested('SaveAsNewRecord')}
          onSelect={() => {
            handleChoose(RecordChoice.SaveAsNewRecord())
          }}
        />
        <ChoiceOption
          name={radioName}
          value="DontAdd"
          label={DONT_ADD_LABEL}
          consequence={dontAddConsequence({ referrers, title })}
          checked={isChosen('DontAdd')}
          suggestionReason={suggestionReasonIfSuggested('DontAdd')}
          onSelect={() => {
            handleChoose(RecordChoice.DontAdd())
          }}
        />
      </div>
      <ChoiceChangeConfirm {...choiceChangeConfirm} />
    </fieldset>
  )
}

export { RecordChoiceRadioGroup }
export type { RecordChoiceRadioGroupProps }
