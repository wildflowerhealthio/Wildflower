import { Option } from 'effect'
import type { JSX } from 'react'

import { COMBINE_INTO_IMPORTED_LABEL } from '../../wording/plan-text.ts'
import { ChoiceOption } from './choice-option.tsx'

/**
 * "Combine into this imported record", selected, over where the record goes
 * with its kept record, which names that record
 * (`CombinedRecordText.combinedIntoTextWithWayOutOf`). It is shown only while that is the
 * record's choice, which the combine dialog makes, so selecting it changes
 * nothing; any other option takes the record out of the combination.
 */
const CombinedIntoKeptOption = ({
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
    value="CombineIntoIncomingRecord"
    label={COMBINE_INTO_IMPORTED_LABEL}
    consequence={whereItGoes}
    checked
    suggestionReason={Option.none()}
    onSelect={() => {}}
  />
)

export { CombinedIntoKeptOption }
