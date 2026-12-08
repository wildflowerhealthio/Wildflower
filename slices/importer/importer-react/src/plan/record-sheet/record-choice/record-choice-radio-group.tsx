import { PlanEntry, RecordChoice, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { type PossibleMerge } from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Chip, LinkButton } from '@wildflowerhealthio/react-tundraish'
import { Array as Arr, type DateTime, Option } from 'effect'
import { type JSX, type ReactNode, useId } from 'react'

import { UpdateWithImportCheckbox } from '../../differences-tray.tsx'
import * as ExistingRecordQuery from '../../existing-picker/existing-record-query.ts'
import { useImportActions } from '../../import-actions-context.ts'
import * as MergeDifferences from '../../merge-differences.ts'
import {
  CHANGE_EXISTING_LABEL,
  CHOOSE_AN_EXISTING_LABEL,
  DONT_ADD_LABEL,
  dontAddConsequence,
  existingRecordLabel,
  ON_IMPORT_HEADING,
  SAVE_AS_NEW_LABEL,
  saveAsNewConsequence,
  SUGGESTED_CHIP,
  USE_EXISTING_LABEL,
  existingRecordConsequence,
} from '../../wording/plan-text.ts'
import { existingRecordTitleOf } from '../../wording/row-text.ts'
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
  readonly importInFlight: boolean
  /** Called with the record's own key: opens the existing-record picker the sheet shows. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
}

/** A record choice's tag: which of the three options it is. */
type ChoiceTag = RecordChoice.Type['_tag']

/**
 * One option of the choice: its radio, named by its label and described by
 * its consequence, with the Suggested chip and the suggestion's reason when
 * the suggestion chose it; under those, what only this option offers
 * (`children`).
 */
const ChoiceOption = ({
  name,
  value,
  label,
  consequence,
  checked,
  disabled = false,
  suggestionReason,
  describingChildDomId,
  onSelect,
  children,
}: {
  /** The radio group's name, which its radios share. */
  readonly name: string
  readonly value: ChoiceTag
  readonly label: string
  /** What choosing the option does, in a sentence. */
  readonly consequence: string
  readonly checked: boolean
  /** Whether the option cannot be chosen as it stands. */
  readonly disabled?: boolean
  /** Why the suggestion chose this option; `None` when it chose another, or none. */
  readonly suggestionReason: Option.Option<string>
  /** The DOM id of the one of `children` that describes the radio too, after its consequence. */
  readonly describingChildDomId?: string
  readonly onSelect?: () => void
  readonly children?: ReactNode
}): JSX.Element => {
  const labelDomId = useId()
  const suggestedDomId = useId()
  const suggestionDomId = useId()
  const consequenceDomId = useId()
  return (
    <div
      className={cn(
        styles['record-choice-radio-group__option'],
        checked && styles['record-choice-radio-group__option--chosen']
      )}
    >
      <label className={styles['record-choice-radio-group__choice']}>
        <input
          type="radio"
          className="radio-3"
          name={name}
          value={value}
          checked={checked}
          disabled={disabled}
          aria-labelledby={labelDomId}
          aria-describedby={[
            ...Option.match(suggestionReason, {
              onNone: () => [],
              onSome: () => [suggestedDomId, suggestionDomId],
            }),
            consequenceDomId,
            ...Arr.fromNullable(describingChildDomId),
          ].join(' ')}
          onChange={onSelect}
        />
        <span className={styles['record-choice-radio-group__text']}>
          <span className={styles['record-choice-radio-group__heading']}>
            <span id={labelDomId} className={styles['record-choice-radio-group__label']}>
              {label}
            </span>
            {suggestionReason.pipe(
              Option.map(() => (
                <span key="suggested" id={suggestedDomId}>
                  <Chip>{SUGGESTED_CHIP}</Chip>
                </span>
              )),
              Option.getOrNull
            )}
          </span>
          {suggestionReason.pipe(
            Option.map((reason) => (
              <span
                key="reason"
                id={suggestionDomId}
                className={styles['record-choice-radio-group__reason']}
              >
                {reason}
              </span>
            )),
            Option.getOrNull
          )}
          <span id={consequenceDomId} className={styles['record-choice-radio-group__consequence']}>
            {consequence}
          </span>
        </span>
      </label>
      {children === undefined ? null : (
        <div className={styles['record-choice-radio-group__more']}>{children}</div>
      )}
    </div>
  )
}

/**
 * What the import does with one record, in its sheet: one radio group,
 * "On import", of use this existing record, save as a new record and don't
 * add, each with what choosing it does. The option the record's suggestion
 * chose carries a Suggested chip and why.
 *
 * @remarks
 * "Use this existing record" is offered when the record has an existing
 * record, or is of a type an existing-record query can be made for
 * (`ExistingRecordQuery.queriableResourceTypeOf`), which alone decides
 * whether the choice links into the picker. The existing record it
 * uses is the one the record's choice merges into, else the one its
 * suggestion merges into, else the first of its possible merges. It
 * carries the Suggested chip only while that record is the suggestion's.
 * Choosing it merges into that record, taking the fields
 * that fill a gap (`RecordChoice.mergeFillingGaps`). Chosen or not, it
 * names that record, which describes its radio after its consequence.
 * Once chosen it links to the existing-record picker to change it, for
 * such a type, and, when the import differs from it, offers to
 * update it with the import's details. While the record has no existing
 * record, its radio is disabled and a button opens the picker: nothing is
 * chosen until a record is picked there.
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
  importInFlight,
  openExistingRecordPicker,
}: RecordChoiceRadioGroupProps): JSX.Element => {
  const { makeChoice } = useImportActions()
  const radioName = useId()
  const existingLabelDomId = useId()
  const { key } = entry.record
  const choice = PlanEntry.effectiveChoice(entry)
  const isChosen = (tag: ChoiceTag): boolean => Option.exists(choice, RecordChoice.is(tag))
  const suggestionReasonIfSuggested = (tag: ChoiceTag): Option.Option<string> =>
    Option.liftPredicate(suggestionReason, () =>
      Option.exists(entry.suggestion.choice, RecordChoice.is(tag))
    )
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
    makeChoice([key], chosen)
  }
  const handleOpenPicker = (): void => {
    openExistingRecordPicker(key)
  }
  return (
    <fieldset disabled={importInFlight} className={styles['record-choice-radio-group']}>
      <div
        role="radiogroup"
        aria-label={ON_IMPORT_HEADING}
        className={styles['record-choice-radio-group__options']}
      >
        {existingToUse.pipe(
          Option.map((possibleMerge) => {
            const { existing, differences } = possibleMerge
            const fieldsTaken = MergeDifferences.fieldsTakenInto(choice, existing)
            return (
              <ChoiceOption
                key="use-existing"
                name={radioName}
                value="MergeIntoExistingRecord"
                label={USE_EXISTING_LABEL}
                consequence={existingRecordConsequence({ hasExisting: true, referrers })}
                checked={Option.isSome(fieldsTaken)}
                suggestionReason={Option.liftPredicate(suggestionReason, () =>
                  Option.contains(suggestedMerge, possibleMerge)
                )}
                describingChildDomId={existingLabelDomId}
                onSelect={() => {
                  handleChoose(RecordChoice.mergeFillingGaps(existing, differences))
                }}
              >
                <span className={styles['record-choice-radio-group__existing']}>
                  <span
                    id={existingLabelDomId}
                    className={styles['record-choice-radio-group__existing-label']}
                  >
                    {existingRecordLabel(existingRecordTitleOf(now, existing))}
                  </span>
                  {isQueriable && Option.isSome(fieldsTaken) ? (
                    <LinkButton onClick={handleOpenPicker}>{CHANGE_EXISTING_LABEL}</LinkButton>
                  ) : null}
                </span>
                {fieldsTaken.pipe(
                  Option.filter(() => differences.length > 0),
                  Option.map((fieldsTakenNow) => (
                    <UpdateWithImportCheckbox
                      key="update"
                      possibleMerge={possibleMerge}
                      fieldsTaken={fieldsTakenNow}
                      onChoose={handleChoose}
                    />
                  )),
                  Option.getOrNull
                )}
              </ChoiceOption>
            )
          }),
          Option.orElse(() =>
            Option.liftPredicate(
              <ChoiceOption
                key="use-existing"
                name={radioName}
                value="MergeIntoExistingRecord"
                label={USE_EXISTING_LABEL}
                consequence={existingRecordConsequence({ hasExisting: false, referrers })}
                checked={false}
                disabled
                suggestionReason={Option.none()}
              >
                <button type="button" className="button-2 outline" onClick={handleOpenPicker}>
                  {CHOOSE_AN_EXISTING_LABEL}
                </button>
              </ChoiceOption>,
              () => isQueriable
            )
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
    </fieldset>
  )
}

export { RecordChoiceRadioGroup }
export type { RecordChoiceRadioGroupProps }
