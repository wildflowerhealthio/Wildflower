import type { RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { propsAreEffectTsEqual } from '@wildflowerhealthio/react-kitchen-sink'
import { Chip } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, memo, useRef } from 'react'
import { flushSync } from 'react-dom'

import * as ExistingRecordQuery from '../../existing-picker/existing-record-query.ts'
import { useImportActions } from '../../import-actions-context.ts'
import { useOpenRecordAction } from '../../open-record-action-context.ts'
import { RowDetailText } from '../../row-detail-text.tsx'
import {
  CHANGED_CHIP,
  CHOOSE_ANOTHER_EXISTING_LABEL,
  onImportLabel,
  SELECT_PLACEHOLDER,
  USE_EXISTING_LINK_LABEL,
} from '../../wording/plan-text.ts'
import * as AutomaticChoiceRecordRows from './automatic-choice-record-rows.ts'
import { RecordRow } from './record-row/record-row.tsx'
import { type RowOptionValue, rowOptionsOf, selectedValueOf } from './row-options.ts'

/** What {@link AutomaticChoiceRecordRow} shows and does. */
interface AutomaticChoiceRecordRowProps {
  readonly row: AutomaticChoiceRecordRows.Row
  /** The row's last line: its reason tag, and what its section adds to it. */
  readonly reasonLine: string
  /** Called with the row's own record's key: opens the existing-record picker its group shows. */
  readonly openPicker: (key: RecordKey.Type) => void
}

/**
 * One record decided automatically: its title, with a Changed chip once the
 * reviewer changed its choice, its detail and its reason line, which
 * together are a button that opens the record's sheet, and its choice:
 * use one of its existing records, save it as a new record, or don't add it.
 * Reset is offered only for a changed row; it takes itself away, so once the
 * row is back to its suggestion, focus moves to the row's choice. A Patient's
 * or a Practitioner's row also links to the existing-record picker: "Use
 * existing…" while it has no existing record, else "Choose another existing
 * record…". Its group holds which record the picker is open for and shows
 * the picker; the picker puts focus back on the link when it closes.
 *
 * @remarks
 * Exported memoised ({@link AutomaticChoiceRecordRow}): it renders again only when
 * one of its props changes in value (`propsAreEffectTsEqual`). Its row is a `Data`
 * value of what it shows, and its group's `openPicker` is the same function
 * on every render. It reads the import's actions (`useImportActions`) and
 * the page's `openRecord` (`useOpenRecordAction`) from context, each the same on
 * every render, and calls them, as `openPicker`, with its record's key.
 * So after a choice it renders again only when what it shows changed.
 */
const UnmemoisedAutomaticChoiceRecordRow = ({
  row,
  reasonLine,
  openPicker,
}: AutomaticChoiceRecordRowProps): JSX.Element => {
  const { makeChoice, resetChoices } = useImportActions()
  const openRecord = useOpenRecordAction()
  const options = rowOptionsOf(row)
  const isChanged = AutomaticChoiceRecordRows.isChanged(row)
  const rowRef = useRef<HTMLDivElement>(null)
  const { entry } = row
  const { key } = entry.record
  const queriableType = ExistingRecordQuery.queriableResourceTypeOf(entry.record)
  const handleReset = (): void => {
    // The Reset link takes itself away: commit the reset now, then focus the
    // row's choice, so focus is not left on nothing.
    flushSync(() => {
      resetChoices([key])
    })
    rowRef.current?.querySelector('select')?.focus()
  }
  const handleChoose = (value: RowOptionValue): void => {
    const picked = options.find((option) => option.value === value)
    if (picked !== undefined) makeChoice([key], picked.choice)
  }
  const handlePickExisting = (): void => {
    openPicker(key)
  }
  const handleOpen = (): void => {
    openRecord(key)
  }
  return (
    <RecordRow
      ref={rowRef}
      title={row.title}
      badge={isChanged ? <Chip>{CHANGED_CHIP}</Chip> : null}
      detail={<RowDetailText detail={row.detail} />}
      reason={reasonLine}
      choices={options}
      choice={Option.getOrNull(
        selectedValueOf(
          entry,
          row.possibleMerges.map(({ possibleMerge }) => possibleMerge)
        )
      )}
      placeholder={SELECT_PLACEHOLDER}
      onChoose={handleChoose}
      onOpen={handleOpen}
      choiceLabel={onImportLabel(row.title)}
      onReset={isChanged ? handleReset : undefined}
      action={Option.getOrUndefined(
        Option.map(queriableType, () => ({
          label:
            row.possibleMerges.length === 0
              ? USE_EXISTING_LINK_LABEL
              : CHOOSE_ANOTHER_EXISTING_LABEL,
          onClick: handlePickExisting,
        }))
      )}
    />
  )
}

/** {@link UnmemoisedAutomaticChoiceRecordRow}, memoised over props compared by value (`propsAreEffectTsEqual`). */
const AutomaticChoiceRecordRow = memo(UnmemoisedAutomaticChoiceRecordRow, propsAreEffectTsEqual)

export { AutomaticChoiceRecordRow }
export type { AutomaticChoiceRecordRowProps }
