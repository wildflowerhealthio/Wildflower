import type { PlanEntry } from '@wildflowerhealthio/importer-core/domain'
import { LinkButton } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useRef } from 'react'
import { flushSync } from 'react-dom'

import { useImportActions } from '../../import-actions-context.ts'
import { CHANGE_EDIT_LABEL, EDIT_JSON_LABEL, REMOVE_EDIT_LABEL } from '../../wording/plan-text.ts'
import styles from './record-edit-links.module.css'

/** What {@link RecordEditLinks} shows and does. */
interface RecordEditLinksProps {
  /** The record's entry in the plan, edited or not. */
  readonly entry: PlanEntry.Type
  /** Whether the write is in flight: no edit can be made until it settles. */
  readonly writeInFlight: boolean
  /** Open the editor of the record's JSON, which the sheet shows. */
  readonly openResourceEditor: () => void
}

/**
 * The way into a record's JSON editor, in its sheet: a link, **Edit JSON**,
 * which reads **Change edit** once the record is edited, beside **Remove
 * edit**, which takes the edit away (the import's `editRecord`,
 * `useImportActions`). Remove edit takes itself away, so it commits the
 * removal and moves focus to the link beside it.
 */
const RecordEditLinks = ({
  entry,
  writeInFlight,
  openResourceEditor,
}: RecordEditLinksProps): JSX.Element => {
  const { editRecord } = useImportActions()
  const linksRef = useRef<HTMLFieldSetElement>(null)
  const isEdited = Option.isSome(entry.edit)
  const handleRemoveEdit = (): void => {
    flushSync(() => {
      editRecord(entry.record.key, Option.none())
    })
    linksRef.current?.querySelector('button')?.focus()
  }
  return (
    <fieldset ref={linksRef} disabled={writeInFlight} className={styles['record-edit-links']}>
      <LinkButton onClick={openResourceEditor}>
        {isEdited ? CHANGE_EDIT_LABEL : EDIT_JSON_LABEL}
      </LinkButton>
      {isEdited ? <LinkButton onClick={handleRemoveEdit}>{REMOVE_EDIT_LABEL}</LinkButton> : null}
    </fieldset>
  )
}

export { RecordEditLinks }
export type { RecordEditLinksProps }
