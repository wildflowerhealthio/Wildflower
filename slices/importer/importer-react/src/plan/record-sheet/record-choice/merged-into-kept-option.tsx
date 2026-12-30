import { Option } from 'effect'
import type { JSX } from 'react'

import { MERGE_INTO_IMPORTED_LABEL } from '../../wording/plan-text.ts'
import { ChoiceOption } from './choice-option.tsx'

/**
 * "Merge into this imported record", selected, over where the record goes
 * with its kept record, which names that record
 * (`CombinedRecordText.mergedIntoTextWithWayOutOf`). It is shown only while that is the
 * record's choice, which the combine dialog makes, so selecting it changes
 * nothing; any other option takes the record out of the combination.
 */
const MergedIntoKeptOption = ({
  name,
  whereItGoes,
}: {
  /** The radio group's name, which its radios share. */
  readonly name: string
  /** Where the record goes with its kept record, as a sentence. */
  readonly whereItGoes: string
}): JSX.Element => (
  <ChoiceOption
    name={name}
    value="CombineWithIncomingRecord"
    label={MERGE_INTO_IMPORTED_LABEL}
    consequence={whereItGoes}
    checked
    suggestionReason={Option.none()}
    onSelect={() => {}}
  />
)

export { MergedIntoKeptOption }
