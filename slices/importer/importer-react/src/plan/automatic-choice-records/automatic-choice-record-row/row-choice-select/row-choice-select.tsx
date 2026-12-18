import { RecordKeyed } from '@wildflowerhealthio/importer-core/domain'
import { cn } from '@wildflowerhealthio/react-kitchen-sink'
import { Array as Arr, Option } from 'effect'
import { type ChangeEvent, type JSX, useRef, useState } from 'react'

import { useImportActions } from '../../../import-actions-context.ts'
import { onImportLabel, SELECT_PLACEHOLDER } from '../../../wording/plan-text.ts'
import type * as AutomaticChoiceRecordRows from '../automatic-choice-record-rows.ts'
import * as RowChoices from './row-choices.ts'
import styles from './row-choice-select.module.css'

/** The colour the choice wears: its shown choice's tone, or `warning` while none is shown. */
type SelectTone = RowChoices.Tone | 'warning'

/** What {@link RowChoiceSelect} shows and does. */
interface RowChoiceSelectProps {
  readonly row: AutomaticChoiceRecordRows.Row
}

/**
 * A row's choice: a native `<select>` of what to do with its record
 * (`RowChoices.choicesOf`), named "On import: Tyra Banks", coloured by the
 * shown choice's tone. While none of them is the record's choice, "Select…"
 * fills it and it wears the warning tone.
 *
 * @remarks
 * The select holds choices only: an action in its list would run as a
 * keyboard reader arrows past it, since a closed select changes its value
 * per option on Windows and in Firefox. A choice's value is its place in the
 * list.
 *
 * For the same reason a choice the keys moved the select to is held, not
 * made: the select shows it (its tone too), and it is made on Enter or when
 * focus leaves the select, so arrowing across the list makes one choice,
 * and an edited record's page asks once whether to remove its edits, not at
 * each option passed. Arrowing back to the record's choice drops the one
 * held, and so does Escape. A choice picked from the opened list is made at
 * once: the list changes the value once, on the pick, which follows a
 * pointer press (a click or a tap) or, in a list the page sees keys in
 * (Windows, Linux, Firefox), the Enter that picks it. A macOS menu keeps its
 * keys from the page, so a pick from one opened by the keyboard is held like
 * an arrowed one, made on a second Enter or on leaving.
 */
const RowChoiceSelect = ({ row }: RowChoiceSelectProps): JSX.Element => {
  const { makeChoice } = useImportActions()
  const [heldIndex, setHeldIndex] = useState<Option.Option<number>>(Option.none())
  // Whether the next change is a pick from the opened list (after a pointer
  // press or Enter) rather than a closed select's move per key.
  const nextChangePicks = useRef(false)
  const choices = RowChoices.choicesOf(row)
  const selectedIndex = RowChoices.selectedIndexOf(row, choices)
  const shownIndex = Option.orElse(heldIndex, () => selectedIndex)
  const shownTone = shownIndex.pipe(
    Option.flatMap((index) => Arr.get(choices, index)),
    Option.map(({ tone }): SelectTone => tone),
    Option.getOrElse((): SelectTone => 'warning')
  )
  const makeChoiceAt = (index: number): void => {
    const picked = Arr.get(choices, index)
    if (Option.isSome(picked)) void makeChoice([RecordKeyed.keyOf(row)], picked.value.choice)
  }
  const handleChange = (event: ChangeEvent<HTMLSelectElement>): void => {
    const index = Number(event.target.value)
    if (Option.contains(selectedIndex, index)) setHeldIndex(Option.none())
    else if (nextChangePicks.current) {
      setHeldIndex(Option.none())
      makeChoiceAt(index)
    } else setHeldIndex(Option.some(index))
  }
  const makeHeldChoice = (): void => {
    setHeldIndex(Option.none())
    if (Option.isSome(heldIndex)) makeChoiceAt(heldIndex.value)
  }
  return (
    <span className={cn(styles['row-choice-select'], styles[`row-choice-select--${shownTone}`])}>
      <select
        className={styles['row-choice-select__select']}
        aria-label={onImportLabel(row.title)}
        value={Option.match(shownIndex, { onNone: () => '', onSome: String })}
        onChange={handleChange}
        onPointerDown={() => {
          nextChangePicks.current = true
        }}
        onKeyDown={(event) => {
          nextChangePicks.current = event.key === 'Enter'
          if (event.key === 'Enter' && Option.isSome(heldIndex)) {
            event.preventDefault()
            makeHeldChoice()
          }
          if (event.key === 'Escape') setHeldIndex(Option.none())
        }}
        onBlur={makeHeldChoice}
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
  )
}

export { RowChoiceSelect }
