import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { EDIT_KEPT_RECORD_LINE } from '../../wording/plan-text.ts'
import styles from './edit-kept-record-note.module.css'

/** What {@link EditKeptRecordNote} names and does. */
interface EditKeptRecordNoteProps {
  /** The kept record as a sentence names it (`MergedRecordText.recordFromFileOf`). */
  readonly keptRecord: string
  /** Show the kept record in the sheet, where its JSON is edited. */
  readonly openKeptRecord: () => void
}

/**
 * Said in a merged record's sheet where a record's links into its JSON
 * editor are (`RecordEditLinks`): only its identifiers are written, with
 * its kept record, wherever that goes, so it has no editor, and the kept
 * record, a link that shows it in the sheet, is where to edit.
 */
const EditKeptRecordNote = ({
  keptRecord,
  openKeptRecord,
}: EditKeptRecordNoteProps): JSX.Element => (
  <p className={styles['edit-kept-record-note']}>
    {EDIT_KEPT_RECORD_LINE} <LinkButton onClick={openKeptRecord}>{keptRecord}</LinkButton>
  </p>
)

export { EditKeptRecordNote }
