import type { PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, type RefObject, useRef } from 'react'

import { useImportActions } from '../../import-actions-context.ts'
import { CHANGE_EDIT_LABEL, EDIT_JSON_LABEL, REMOVE_EDIT_LABEL } from '../../wording/plan-text.ts'
import styles from './record-edit-links.module.css'

/** What {@link RecordEditLinks} shows and does. */
interface RecordEditLinksProps {
  /** The record's entry in the plan, edited or not. */
  readonly entry: PlanEntry.Type
  /** Whether the write is in flight: no edit can be made until it settles. */
  readonly writeInFlight: boolean
  /**
   * Whether the files are read again under changed settings: the read
   * again keeps no edit, so none is started or changed until it settles.
   * Remove edit stays.
   */
  readonly isReadingAgain: boolean
  /** Open the editor of the record's JSON, which the sheet shows. */
  readonly openResourceEditor: () => void
  /** The sheet's title, focusable from script: where focus goes when the link beside Remove edit is disabled. */
  readonly titleRef: RefObject<HTMLHeadingElement | null>
}

/**
 * The way into a record's JSON editor, in its sheet: a link, **Edit JSON**,
 * which reads **Change edit** once the record is edited, beside **Remove
 * edit**, which takes the edit away (the import's `setRecordEdit`,
 * `useImportActions`). Remove edit takes itself away once the removal is
 * applied, so it moves focus to the link beside it, which stays. While the
 * files are read again, Edit JSON and Change edit are disabled, and focus
 * goes to the sheet's title instead.
 */
const RecordEditLinks = ({
  entry,
  writeInFlight,
  isReadingAgain,
  openResourceEditor,
  titleRef,
}: RecordEditLinksProps): JSX.Element => {
  const { setRecordEdit } = useImportActions()
  const editLinkRef = useRef<HTMLButtonElement>(null)
  const isEdited = Option.isSome(entry.edit)
  const handleRemoveEdit = (): void => {
    setRecordEdit(entry.record.key, Option.none())
    const focusTarget = isReadingAgain ? titleRef : editLinkRef
    focusTarget.current?.focus()
  }
  return (
    <fieldset disabled={writeInFlight} className={styles['record-edit-links']}>
      <LinkButton ref={editLinkRef} onClick={openResourceEditor} disabled={isReadingAgain}>
        {isEdited ? CHANGE_EDIT_LABEL : EDIT_JSON_LABEL}
      </LinkButton>
      {isEdited ? <LinkButton onClick={handleRemoveEdit}>{REMOVE_EDIT_LABEL}</LinkButton> : null}
    </fieldset>
  )
}

export { RecordEditLinks }
export type { RecordEditLinksProps }
