import { PlanEntry, type RecordKey } from '@wildflowerhealthio/importer-core/domain'
import { propsAreEffectTsEqual } from '@wildflowerhealthio/react-kitchen-sink'
import { Chip, LinkButton } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, memo, useRef } from 'react'
import { flushSync } from 'react-dom'

import { ChoiceChangeConfirm, useChoiceChangeConfirm } from '../../choice-change-confirm/index.ts'
import * as ExistingRecordQuery from '../../existing-picker/existing-record-query.ts'
import { useImportActions } from '../../import-actions-context.ts'
import { useOpenRecordAction } from '../../open-record-action-context.ts'
import { RowDetailText } from '../../row-detail-text.tsx'
import {
  CHANGED_CHIP,
  CHOOSE_ANOTHER_EXISTING_LABEL,
  EDITED_CHIP,
  RESET_LABEL,
  USE_EXISTING_LINK_LABEL,
} from '../../wording/plan-text.ts'
import * as AutomaticChoiceRecordRows from './automatic-choice-record-rows.ts'
import { RowChoiceSelect } from './row-choice-select/row-choice-select.tsx'
import styles from './automatic-choice-record-row.module.css'

/** What {@link AutomaticChoiceRecordRow} shows and does. */
interface AutomaticChoiceRecordRowProps {
  readonly row: AutomaticChoiceRecordRows.Row
  /** Called with the row's own record's key: opens the existing-record picker its group shows. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
}

/**
 * One record decided automatically: its title, with a Changed chip once the
 * reviewer changed its choice and an Edited chip once they edited the
 * record, its detail and its reason line, which together are a button that
 * opens the record's sheet, and its choice (`RowChoiceSelect`): use one of
 * its existing records, save it as a new record, or don't add it. Reset is
 * offered only for a changed row. A reset that moves where an edited
 * record's edit starts removes the edit (`PlanEntry.withChoiceCleared`),
 * so it asks first (`ChoiceChangeConfirm`). Reset
 * takes itself away, so once the row is back to its suggestion, focus
 * moves to the row's choice. A Patient's or a
 * Practitioner's row also links, under its choice, to the existing-record
 * picker: "Use existing…" while it has no existing record, else "Choose
 * another existing record…". Its group holds which record the picker is
 * open for and shows the picker; the picker puts focus back on the link
 * when it closes. Below 768px the choice drops under the text at full
 * width.
 *
 * @remarks
 * Exported memoised ({@link AutomaticChoiceRecordRow}): it renders again only when
 * one of its props changes in value (`propsAreEffectTsEqual`). Its row is a `Data`
 * value of what it shows, and its group's `openExistingRecordPicker` is the same function
 * on every render. It reads the import's actions (`useImportActions`) and
 * the page's `openRecord` (`useOpenRecordAction`) from context, each the same on
 * every render, and calls them, as `openExistingRecordPicker`, with its record's key.
 * So after a choice it renders again only when what it shows changed.
 */
const UnmemoisedAutomaticChoiceRecordRow = ({
  row,
  openExistingRecordPicker,
}: AutomaticChoiceRecordRowProps): JSX.Element => {
  const { resetChoices } = useImportActions()
  const { changeAskingIfEditsRemoved, choiceChangeConfirm } = useChoiceChangeConfirm('Record')
  const openRecord = useOpenRecordAction()
  const isChanged = AutomaticChoiceRecordRows.isChanged(row)
  const rowRef = useRef<HTMLDivElement>(null)
  const { key } = row.entry.record
  const queriableType = ExistingRecordQuery.queriableResourceTypeOf(row.entry.record)
  const handleReset = (): void => {
    // The Reset link takes itself away: commit the reset now, then focus the
    // row's choice, so focus is not left on nothing. A reset that removes
    // the record's edit asks first.
    changeAskingIfEditsRemoved(
      PlanEntry.editsRemovedBy([row.entry], PlanEntry.withChoiceCleared),
      () => {
        flushSync(() => {
          resetChoices([key])
        })
        rowRef.current?.querySelector('select')?.focus()
      }
    )
  }
  const handlePickExisting = (): void => {
    openExistingRecordPicker(key)
  }
  const handleOpen = (): void => {
    openRecord(key)
  }
  return (
    <div ref={rowRef} className={styles['automatic-choice-record-row']}>
      <button
        type="button"
        className={styles['automatic-choice-record-row__text']}
        onClick={handleOpen}
      >
        <span className={styles['automatic-choice-record-row__title']}>
          <span>{row.title}</span>
          {isChanged ? <Chip>{CHANGED_CHIP}</Chip> : null}
          {AutomaticChoiceRecordRows.isEdited(row) ? <Chip>{EDITED_CHIP}</Chip> : null}
        </span>
        <span className={styles['automatic-choice-record-row__detail']}>
          <RowDetailText detail={row.detail} />
        </span>
        <span className={styles['automatic-choice-record-row__reason']}>{row.reasonLine}</span>
      </button>
      {isChanged ? (
        <LinkButton className={styles['automatic-choice-record-row__reset']} onClick={handleReset}>
          {RESET_LABEL}
        </LinkButton>
      ) : null}
      <span className={styles['automatic-choice-record-row__end']}>
        <RowChoiceSelect row={row} />
        {queriableType.pipe(
          Option.map(() => (
            <LinkButton
              key="pick-existing"
              className={styles['automatic-choice-record-row__pick-existing']}
              onClick={handlePickExisting}
            >
              {row.possibleMerges.length === 0
                ? USE_EXISTING_LINK_LABEL
                : CHOOSE_ANOTHER_EXISTING_LABEL}
            </LinkButton>
          )),
          Option.getOrNull
        )}
      </span>
      <ChoiceChangeConfirm {...choiceChangeConfirm} />
    </div>
  )
}

/** {@link UnmemoisedAutomaticChoiceRecordRow}, memoised over props compared by value (`propsAreEffectTsEqual`). */
const AutomaticChoiceRecordRow = memo(UnmemoisedAutomaticChoiceRecordRow, propsAreEffectTsEqual)

export { AutomaticChoiceRecordRow }
export type { AutomaticChoiceRecordRowProps }
