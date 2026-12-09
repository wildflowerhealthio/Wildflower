import { PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Option } from 'effect'
import type { ChangeEvent, JSX } from 'react'

import {
  ChoiceChangeConfirm,
  useChoiceChangeConfirm,
} from '../../../choice-change-confirm/index.ts'
import { useImportActions } from '../../../import-actions-context.ts'
import { onImportLabel, SELECT_PLACEHOLDER } from '../../../wording/plan-text.ts'
import type * as AutomaticChoiceRecordRows from '../automatic-choice-record-rows.ts'
import * as RowChoices from './row-choices.ts'
import styles from './row-choice-select.module.css'

/** The colour the choice wears: its picked choice's tone, or `warning` while none is picked. */
type SelectTone = RowChoices.Tone | 'warning'

/** What {@link RowChoiceSelect} shows and does. */
interface RowChoiceSelectProps {
  readonly row: AutomaticChoiceRecordRows.Row
}

/**
 * A row's choice: a native `<select>` of what to do with its record
 * (`RowChoices.choicesOf`), named "On import: Tyra Banks", coloured by the
 * picked choice's tone. While none of them is the record's choice, "Select…"
 * fills it and it wears the warning tone.
 *
 * @remarks
 * The select holds choices only: an action in its list would run as a
 * keyboard reader arrows past it, since a closed select changes its value
 * per option on Windows and in Firefox. A choice's value is its place in the
 * list.
 *
 * A choice that moves where an edited record's edit starts asks first,
 * since it removes the edit (`PlanEntry.withChoice`, `ChoiceChangeConfirm`);
 * Cancel leaves the select as it was.
 */
const RowChoiceSelect = ({ row }: RowChoiceSelectProps): JSX.Element => {
  const { makeChoice } = useImportActions()
  const { changeAskingIfEditsRemoved, choiceChangeConfirm } = useChoiceChangeConfirm('Record')
  const choices = RowChoices.choicesOf(row)
  const selectedIndex = RowChoices.selectedIndexOf(row.entry, choices)
  const selectedTone = selectedIndex.pipe(
    Option.flatMap((index) => Arr.get(choices, index)),
    Option.map(({ tone }): SelectTone => tone),
    Option.getOrElse((): SelectTone => 'warning')
  )
  const handleChange = (event: ChangeEvent<HTMLSelectElement>): void => {
    const picked = Arr.get(choices, Number(event.target.value))
    if (Option.isNone(picked)) return
    const { choice } = picked.value
    changeAskingIfEditsRemoved(
      PlanEntry.editsRemovedBy([row.entry], (entry) => PlanEntry.withChoice(entry, choice)),
      () => {
        makeChoice([row.entry.record.key], choice)
      }
    )
  }
  return (
    <>
      <span
        className={cn(styles['row-choice-select'], styles[`row-choice-select--${selectedTone}`])}
      >
        <select
          className={styles['row-choice-select__select']}
          aria-label={onImportLabel(row.title)}
          value={Option.match(selectedIndex, { onNone: () => '', onSome: String })}
          onChange={handleChange}
        >
          {Option.isNone(selectedIndex) ? (
            <option value="" disabled={true}>
              {SELECT_PLACEHOLDER}
            </option>
          ) : null}
          {choices.map(({ label }, index) => (
            // A choice's place is its value, and the choices of a row never reorder.
            // oxlint-disable-next-line react/no-array-index-key -- see above
            <option key={index} value={index}>
              {label}
            </option>
          ))}
        </select>
        <svg
          aria-hidden="true"
          className={styles['row-choice-select__chevron']}
          viewBox="0 0 24 24"
          width="18"
          height="18"
        >
          <path d="M16.59 8.59 12 13.17 7.41 8.59 6 10l6 6 6-6z" />
        </svg>
      </span>
      <ChoiceChangeConfirm {...choiceChangeConfirm} />
    </>
  )
}

export { RowChoiceSelect }
export type { RowChoiceSelectProps }
