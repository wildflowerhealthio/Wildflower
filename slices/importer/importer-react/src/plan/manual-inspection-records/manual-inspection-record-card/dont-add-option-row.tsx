import { RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import type { ReferenceTarget } from '@wildflowerhealthio/importer-core/review'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option } from 'effect'
import type { JSX } from 'react'

import { DONT_ADD_LABEL, dontAddOutcome } from '../../wording/plan-text.ts'
import styles from './dont-add-option-row.module.css'

/** The option row not to add the record, on a line of its own, and what that does once it is selected. */
const DontAddOptionRow = ({
  name,
  stub,
  referrers,
  checked,
  onChoose,
}: {
  readonly name: string
  /** The stub the record's referrers' references land on once it is not added (`ReferenceTarget.stubOf`). */
  readonly stub: ReferenceTarget.StubTarget
  readonly referrers: number
  readonly checked: boolean
  readonly onChoose: (choice: RecordChoice.Type) => void
}): JSX.Element => {
  const handleSelect = (): void => {
    onChoose(RecordChoice.DontAdd())
  }
  return (
    <label className={cn('radio-row', styles['dont-add-option-row'])}>
      <input
        type="radio"
        className="radio-3"
        name={name}
        value="dont-add"
        checked={checked}
        onChange={handleSelect}
      />
      <span>{DONT_ADD_LABEL}</span>
      {(checked ? dontAddOutcome({ referrers, stub }) : Option.none()).pipe(
        Option.map((outcome) => (
          <span key="outcome" className={styles['dont-add-option-row__outcome']}>
            · {outcome}
          </span>
        )),
        Option.getOrNull
      )}
    </label>
  )
}

export { DontAddOptionRow }
