import { RecordKeyed, RecordReviewed } from '@wildflowerhealthio/importer-core/domain'
import { LinkButton, widestLabel } from '@wildflowerhealthio/react-tundraish'
import { type JSX, useRef } from 'react'

import { CHANGE_EDIT_LABEL, EDIT_JSON_LABEL } from '../../wording/plan-text.ts'
import { useWriteInFlight } from '../../write-in-flight-context.ts'
import { RemoveEditButton } from './remove-edit-button.tsx'
import styles from './record-edit-links.module.css'

/** What {@link RecordEditLinks} shows and does. */
interface RecordEditLinksProps {
  /** The record, edited or not. */
  readonly record: RecordKeyed.Type & RecordReviewed.Type
  /**
   * Whether the files are read again under changed settings: the read
   * again keeps no edit, so none is started or changed until it settles.
   * Remove edit stays.
   */
  readonly isReadingAgain: boolean
  /** Open the editor of the record's JSON, which the sheet shows. */
  readonly openResourceEditor: () => void
  /** The sheet's title, focusable from script: where focus goes when the link beside Remove edit is disabled. */
  readonly titleRef: { readonly current: HTMLElement | null }
}

/**
 * The way into a record's JSON editor, in its sheet: a link, **Edit JSON**,
 * which reads **Change edit** once the record is edited, beside **Remove
 * edit**, which asks first and takes the edit away (`RemoveEditButton`).
 * Remove edit takes itself away once the removal is applied, so focus
 * moves to the link beside it, which stays. While the files are read
 * again, Edit JSON and Change edit are disabled, and focus goes to the
 * sheet's title instead. Nothing for a record combined into another imported
 * record: only its identifiers go with its kept record, wherever that goes,
 * so it has no editor (`EditKeptRecordNote` says where to edit instead).
 */
const RecordEditLinks = ({
  record,
  isReadingAgain,
  openResourceEditor,
  titleRef,
}: RecordEditLinksProps): JSX.Element | null => {
  const writeInFlight = useWriteInFlight()
  const editLinkRef = useRef<HTMLButtonElement>(null)
  const isEdited = RecordReviewed.isEdited(record)
  if (RecordReviewed.isCombinedIntoIncoming(record)) return null
  return (
    <fieldset disabled={writeInFlight} className={styles['record-edit-links']}>
      <LinkButton
        ref={editLinkRef}
        onClick={openResourceEditor}
        disabled={isReadingAgain}
        {...widestLabel({ labels: [EDIT_JSON_LABEL, CHANGE_EDIT_LABEL] })}
      >
        {isEdited ? CHANGE_EDIT_LABEL : EDIT_JSON_LABEL}
      </LinkButton>
      {isEdited ? (
        <RemoveEditButton
          recordKey={RecordKeyed.keyOf(record)}
          onRemoved={() => {
            const focusTarget = isReadingAgain ? titleRef : editLinkRef
            focusTarget.current?.focus()
          }}
        />
      ) : null}
    </fieldset>
  )
}

export { RecordEditLinks }
