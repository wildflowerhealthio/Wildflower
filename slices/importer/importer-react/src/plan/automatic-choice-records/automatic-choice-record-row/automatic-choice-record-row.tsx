import {
  type RecordKey,
  RecordKeyed,
  RecordReviewed,
} from '@wildflowerhealthio/importer-core/domain'
import { propsAreEffectTsEqual } from '@wildflowerhealthio/react-kitchen-sink'
import { Chip, LinkButton } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, memo, type RefObject, useLayoutEffect, useRef } from 'react'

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
import type * as AutomaticChoiceRecordRows from './automatic-choice-record-rows.ts'
import { RowChoiceSelect } from './row-choice-select/row-choice-select.tsx'
import styles from './automatic-choice-record-row.module.css'

/** What {@link AutomaticChoiceRecordRow} shows and does. */
interface AutomaticChoiceRecordRowProps {
  readonly row: AutomaticChoiceRecordRows.Row
  /** Called with the row's own record's key: opens the existing-record picker its group shows. */
  readonly openExistingRecordPicker: (key: RecordKey.Type) => void
  /** Its group's heading, focusable from script (`tabIndex={-1}`): where focus goes when the row leaves the page holding it. */
  readonly heading: RefObject<HTMLElement | null>
}

/**
 * One record decided automatically: its title, with a Changed chip once the
 * reviewer changed its choice and an Edited chip once they edited the
 * record, its detail and its reason line, which together are a button that
 * opens the record's sheet, with a chevron at its end, and its choice (`RowChoiceSelect`): use one of
 * its existing records, save it as a new record, or don't add it. Reset is
 * offered only for a changed row; it takes itself away, so once the row is
 * back to its suggestion, focus moves to the row's choice. A reset or a
 * choice can sort the row off its group's shown page or into its closed
 * fold: a row that leaves the page holding focus hands it to its group's
 * `heading`. A reset that
 * removes the record's edit asks first (`ImportActionsProvider`). A Patient's or a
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
  heading,
}: AutomaticChoiceRecordRowProps): JSX.Element => {
  const { resetChoices } = useImportActions()
  const openRecord = useOpenRecordAction()
  const isChanged = RecordReviewed.isChanged(row)
  const rowRef = useRef<HTMLDivElement>(null)
  const key = RecordKeyed.keyOf(row)
  const queriableType = ExistingRecordQuery.queriableResourceTypeOf(row)
  // A choice or Reset can sort the row off the shown page or into the closed
  // fold, unmounting it. A layout effect's cleanup runs while the row is still
  // in the document, so the focus it holds can still be seen and moved.
  useLayoutEffect(() => {
    const rowElement = rowRef.current
    const groupHeadingElement = heading.current
    const handFocusToGroupHeadingAsRowLeaves = (): void => {
      const rowHoldsFocus = rowElement?.contains(document.activeElement) === true
      if (rowHoldsFocus) groupHeadingElement?.focus()
    }
    return handFocusToGroupHeadingAsRowLeaves
  }, [heading])
  const handleReset = (): void => {
    // The Reset link takes itself away: once the reset is made, focus the
    // row's choice, so focus is not left on nothing.
    void resetChoices([key]).then((outcome) => {
      if (outcome === 'Changed') rowRef.current?.querySelector('select')?.focus()
    })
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
        <span className={styles['automatic-choice-record-row__lines']}>
          <span className={styles['automatic-choice-record-row__title']}>
            <span>{row.title}</span>
            {isChanged ? <Chip>{CHANGED_CHIP}</Chip> : null}
            {RecordReviewed.isEdited(row) ? <Chip>{EDITED_CHIP}</Chip> : null}
          </span>
          <span className={styles['automatic-choice-record-row__detail']}>
            <RowDetailText detail={row.detail} />
          </span>
          <span className={styles['automatic-choice-record-row__reason']}>{row.reasonLine}</span>
        </span>
        <svg
          aria-hidden="true"
          className={styles['automatic-choice-record-row__chevron']}
          viewBox="0 0 24 24"
          width="18"
          height="18"
        >
          <path d="M8.59 16.59 13.17 12 8.59 7.41 10 6l6 6-6 6z" />
        </svg>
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
    </div>
  )
}

/** {@link UnmemoisedAutomaticChoiceRecordRow}, memoised over props compared by value (`propsAreEffectTsEqual`). */
const AutomaticChoiceRecordRow = memo(UnmemoisedAutomaticChoiceRecordRow, propsAreEffectTsEqual)

export { AutomaticChoiceRecordRow }
export type { AutomaticChoiceRecordRowProps }
