import { RecordChoice } from '@wildflowerhealthio/importer-core/domain'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Option } from 'effect'
import type { JSX } from 'react'

import { DONT_ADD_LABEL, dontAddOutcome } from '../../wording/plan-text.ts'
import styles from './dont-add-option.module.css'

/** The option not to add the record, on a line of its own, and what that does once it is selected. */
const DontAddOption = ({
  name,
  title,
  referrers,
  checked,
  onChoose,
}: {
  readonly name: string
  /** The record's title in a sentence. */
  readonly title: string
  readonly referrers: number
  readonly checked: boolean
  readonly onChoose: (choice: RecordChoice.Type) => void
}): JSX.Element => {
  const handleSelect = (): void => {
    onChoose(RecordChoice.DontAdd())
  }
  return (
    <label className={cn('radio-row', styles['dont-add-option'])}>
      <input
        type="radio"
        className="radio-3"
        name={name}
        value="dont-add"
        checked={checked}
        onChange={handleSelect}
      />
      <span>{DONT_ADD_LABEL}</span>
      {(checked ? dontAddOutcome({ referrers, title }) : Option.none()).pipe(
        Option.map((outcome) => (
          <span key="outcome" className={styles['dont-add-option__outcome']}>
            · {outcome}
          </span>
        )),
        Option.getOrNull
      )}
    </label>
  )
}

export { DontAddOption }
