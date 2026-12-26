import { Option } from 'effect'
import type { JSX } from 'react'

import {
  CHOOSE_A_RECORD_LINK_LABEL,
  existingRecordConsequence,
  USE_ANOTHER_RECORD_LABEL,
} from '../../wording/plan-text.ts'
import { ChoiceOption } from './choice-option.tsx'

/**
 * "Use another record" while the record has none to merge into: its
 * radio disabled over a button that opens the existing-record picker.
 * Nothing is chosen until a record is picked there.
 */
const ChooseExistingRecordOption = ({
  name,
  referrers,
  isUnneeded,
  onOpenExistingRecordPicker,
}: {
  /** The radio group's name, which its radios share. */
  readonly name: string
  /** How many records of the import reference the record. */
  readonly referrers: number
  /** Whether the record is not needed: no record written references it, so nothing is written for it. */
  readonly isUnneeded: boolean
  readonly onOpenExistingRecordPicker: () => void
}): JSX.Element => (
  <ChoiceOption
    name={name}
    value="MergeIntoExistingRecord"
    label={USE_ANOTHER_RECORD_LABEL}
    consequence={existingRecordConsequence({ hasExisting: false, referrers, isUnneeded })}
    checked={false}
    disabled
    suggestionReason={Option.none()}
  >
    <button type="button" className="button-2 outline" onClick={onOpenExistingRecordPicker}>
      {CHOOSE_A_RECORD_LINK_LABEL}
    </button>
  </ChoiceOption>
)

export { ChooseExistingRecordOption }
