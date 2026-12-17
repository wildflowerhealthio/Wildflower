import { RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import type { PossibleMerge } from '@wildflowerhealthio/importer-core/review'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { type DateTime, Option } from 'effect'
import { type JSX, useId } from 'react'

import { UpdateWithImportCheckbox } from '../../differences-tray.tsx'
import * as MergeDifferences from '../../merge-differences.ts'
import {
  CHANGE_EXISTING_LABEL,
  existingRecordConsequence,
  existingRecordLabel,
  USE_EXISTING_LABEL,
} from '../../wording/plan-text.ts'
import { existingRecordTitleOf } from '../../wording/row-text.ts'
import { ChoiceOption } from './choice-option.tsx'
import styles from './merge-into-this-existing-option.module.css'

/**
 * "Use this existing record" naming the existing record it uses, which
 * describes its radio after its consequence. Selecting it merges into that
 * record, taking the fields that fill a gap
 * (`RecordChoice.mergeFillingGaps`). Once chosen it links to the
 * existing-record picker to change it, for a type an existing-record query
 * can be made for, and, when the import differs from it, offers to update it
 * with the import's details.
 */
const MergeIntoThisExistingOption = ({
  name,
  now,
  possibleMerge,
  choice,
  referrers,
  isUnneeded,
  suggestionReason,
  isQueriable,
  onChoose,
  onOpenExistingRecordPicker,
}: {
  /** The radio group's name, which its radios share. */
  readonly name: string
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.Zoned
  /** The existing record it uses, with what merging into it would change. */
  readonly possibleMerge: PossibleMerge
  /** The record's choice as it stands (`RecordReviewed.effectiveChoiceOf`). */
  readonly choice: Option.Option<RecordChoice.Type>
  /** How many records of the import reference the record. */
  readonly referrers: number
  /** Whether the record is not needed: no record written references it, so nothing is written for it. */
  readonly isUnneeded: boolean
  /** Why the suggestion chose this existing record; `None` when it chose another, or none. */
  readonly suggestionReason: Option.Option<string>
  /** Whether an existing-record query can be made for the record's type (`ExistingRecordQuery.queriableResourceTypeOf`). */
  readonly isQueriable: boolean
  readonly onChoose: (choice: RecordChoice.Type) => void
  readonly onOpenExistingRecordPicker: () => void
}): JSX.Element => {
  const existingLabelDomId = useId()
  const { existing, differences } = possibleMerge
  const fieldsTaken = MergeDifferences.fieldsTakenInto(choice, existing)
  const isChosen = Option.isSome(fieldsTaken)
  return (
    <ChoiceOption
      name={name}
      value="MergeIntoExistingRecord"
      label={USE_EXISTING_LABEL}
      consequence={existingRecordConsequence({ hasExisting: true, referrers, isUnneeded })}
      checked={isChosen}
      suggestionReason={suggestionReason}
      describingChildDomId={existingLabelDomId}
      onSelect={() => {
        onChoose(RecordChoice.mergeFillingGaps(existing, differences))
      }}
    >
      <span className={styles['merge-into-this-existing-option__existing']}>
        <span
          id={existingLabelDomId}
          className={styles['merge-into-this-existing-option__existing-label']}
        >
          {existingRecordLabel(existingRecordTitleOf(now, existing))}
        </span>
        {isQueriable && isChosen ? (
          <LinkButton onClick={onOpenExistingRecordPicker}>{CHANGE_EXISTING_LABEL}</LinkButton>
        ) : null}
      </span>
      {(differences.length > 0 ? fieldsTaken : Option.none()).pipe(
        Option.map((fieldsTakenNow) => (
          <UpdateWithImportCheckbox
            key="update"
            possibleMerge={possibleMerge}
            fieldsTaken={fieldsTakenNow}
            onChoose={onChoose}
          />
        )),
        Option.getOrNull
      )}
    </ChoiceOption>
  )
}

export { MergeIntoThisExistingOption }
