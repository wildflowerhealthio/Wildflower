import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { ConfirmDialog, Dialog } from '@wildflowerhealthio/react-tundraish'
import { Option } from 'effect'
import { type JSX, useState } from 'react'
import { flushSync } from 'react-dom'

import {
  CANCEL_LABEL,
  CLOSE_AND_LOSE_LABEL,
  EDIT_TITLE,
  KEEP_EDIT_LABEL,
  LOSE_TYPED_JSON_QUESTION,
  LOSE_TYPED_RECORD_JSON_LINE,
  RECORD_JSON_LABEL,
} from '../../wording/plan-text.ts'
import { EditRefusalBanner } from './edit-refusal-banner.tsx'
import { isSameResource } from './resource-editor-helpers.ts'
import { ResourceJsonField } from './resource-json-field.tsx'
import { useResourceEditDraft } from './use-resource-edit-draft.ts'
import styles from './resource-editor.module.css'

/** What {@link ResourceEditor} edits and does. */
interface ResourceEditorProps {
  /** The title of the record whose resource is edited. */
  readonly title: string
  /** What keeping an edit does to the record, and what an edit cannot change: said under its title. */
  readonly consequence: string
  /** The resource edited: what an edit of the record starts from (`resourceEditStartsFrom`). */
  readonly resource: FhirResource
  /** Keep `edit`, the resource the reviewer's text decoded to, in place of the record's. */
  readonly onEdit: (edit: FhirResource) => void
  /**
   * The dialog has closed, by Keep edit, Cancel, Escape or its ×, and focus
   * is back on what opened it when that is still on the page: the opener
   * unmounts the editor.
   */
  readonly onClosed: () => void
}

/**
 * The reviewer's JSON editor for one record's resource, in a `Dialog`: the
 * record's title, what keeping an edit does (`consequence`), a text field
 * (`ResourceJsonField`) over the resource as it is written, pretty-printed,
 * then Cancel and Keep edit, over a draft of the edit
 * (`useResourceEditDraft`). The text leaves out every empty array and null that decoding puts
 * back (`editableJsonOf`).
 *
 * @remarks
 * An edit is kept only when it parses as JSON and decodes as a FHIR
 * resource, with `resourceType` and `id` as they were (`tryKeep`). Why an
 * edit is refused is said above the actions, and the dialog stays open.
 *
 * A string value of 10,000 characters or more is shown as a placeholder,
 * `[N bytes]`. A placeholder left as it is keeps the value whole, wherever
 * the edit moves it. Editing or removing one asks first: what is typed
 * there replaces the whole value.
 *
 * Keep edit with text that decodes to the resource as it stood
 * (`isSameResource`), untouched or only laid out another way, keeps nothing
 * and closes, so a record is not marked edited for no edit.
 *
 * Cancel, Escape, the × and a click outside close it, asking first
 * ({@link LOSE_TYPED_JSON_QUESTION}) once the text is other than it was
 * seeded.
 *
 * The text is seeded once, when the editor mounts. Its opener mounts it to
 * open it and unmounts it once it has closed.
 */
const ResourceEditor = ({
  title,
  consequence,
  resource,
  onEdit,
  onClosed,
}: ResourceEditorProps): JSX.Element => {
  const [open, setOpen] = useState(true)
  const [isAskingToClose, setAskingToClose] = useState(false)
  const { text, isTextChanged, changeText, refusal, dismissRefusal, tryKeepText } =
    useResourceEditDraft(resource)

  const handleKeep = (keepEditedShortenedValues: boolean): void => {
    const edit = tryKeepText(keepEditedShortenedValues)
    if (Option.isNone(edit)) return
    if (!isSameResource(resource, edit.value)) onEdit(edit.value)
    setOpen(false)
  }

  const handleClose = (): void => {
    if (isTextChanged) setAskingToClose(true)
    else setOpen(false)
  }

  return (
    <>
      <Dialog
        open={open}
        onClose={onClosed}
        onCancel={(event) => {
          if (!isTextChanged) return
          event.preventDefault()
          setAskingToClose(true)
        }}
        title={EDIT_TITLE}
        width="column"
      >
        <div className={styles['resource-editor__heading']}>
          <h3 className={styles['resource-editor__title']}>{title}</h3>
          <p className={styles['resource-editor__consequence']}>{consequence}</p>
        </div>
        <ResourceJsonField
          aria-label={RECORD_JSON_LABEL}
          value={text}
          onChange={(event) => {
            changeText(event.target.value)
          }}
          rows={20}
        />
        {refusal.pipe(
          Option.map((shown) => (
            <EditRefusalBanner
              key="edit-refusal"
              refusal={shown}
              onGoBack={dismissRefusal}
              onKeepAnyway={() => {
                handleKeep(true)
              }}
            />
          )),
          Option.getOrNull
        )}
        <div className={styles['resource-editor__buttons']}>
          <button type="button" className="button-3 outline" onClick={handleClose}>
            {CANCEL_LABEL}
          </button>
          <button
            type="button"
            className="button-3 filled"
            onClick={() => {
              handleKeep(false)
            }}
          >
            {KEEP_EDIT_LABEL}
          </button>
        </div>
      </Dialog>
      <ConfirmDialog
        open={isAskingToClose}
        title={LOSE_TYPED_JSON_QUESTION}
        confirmLabel={CLOSE_AND_LOSE_LABEL}
        destructive
        pending={false}
        onConfirm={() => {
          // Close the confirm first, so focus goes back into the editor before the editor closes and hands it on.
          flushSync(() => {
            setAskingToClose(false)
          })
          setOpen(false)
        }}
        onCancel={() => {
          setAskingToClose(false)
        }}
      >
        {LOSE_TYPED_RECORD_JSON_LINE}
      </ConfirmDialog>
    </>
  )
}

export { ResourceEditor }
export type { ResourceEditorProps }
