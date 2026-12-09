import { Option } from 'effect'
import type { JSX } from 'react'

import {
  CHOOSE_AN_EXISTING_LABEL,
  existingRecordConsequence,
  USE_EXISTING_LABEL,
} from '../../wording/plan-text.ts'
import { ChoiceOption } from './choice-option.tsx'

/**
 * "Use this existing record" while the record has no existing record: its
 * radio disabled over a button that opens the existing-record picker.
 * Nothing is chosen until a record is picked there.
 */
const ChooseExistingRecordOption = ({
  name,
  referrers,
  onOpenExistingRecordPicker,
}: {
  /** The radio group's name, which its radios share. */
  readonly name: string
  /** How many records of the import reference the record. */
  readonly referrers: number
  readonly onOpenExistingRecordPicker: () => void
}): JSX.Element => (
  <ChoiceOption
    name={name}
    value="MergeIntoExistingRecord"
    label={USE_EXISTING_LABEL}
    consequence={existingRecordConsequence({ hasExisting: false, referrers })}
    checked={false}
    disabled
    suggestionReason={Option.none()}
  >
    <button type="button" className="button-2 outline" onClick={onOpenExistingRecordPicker}>
      {CHOOSE_AN_EXISTING_LABEL}
    </button>
  </ChoiceOption>
)

export { ChooseExistingRecordOption }
