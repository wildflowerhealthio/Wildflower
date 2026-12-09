import type { FhirResource } from '@wildflowerhealthio/fhir-r4/resources'
import { Dialog, ErrorBanner } from '@wildflowerhealthio/react-tundraish'
import { Either } from 'effect'
import { type JSX, useState } from 'react'

import {
  CANCEL_LABEL,
  EDIT_TITLE,
  GO_BACK_LABEL,
  KEEP_ANYWAY_LABEL,
  KEEP_EDIT_LABEL,
  RECORD_JSON_LABEL,
} from '../../wording/plan-text.ts'
import {
  editableJsonOf,
  isSameResource,
  prettyPrintResource,
  type ShortenedValuesEdited,
  tryKeep,
} from './resource-editor-helpers.ts'
import styles from './resource-editor.module.css'

/** What {@link ResourceEditor} edits and does. */
interface ResourceEditorProps {
  /** The title of the record whose resource is edited. */
  readonly title: string
  /** What keeping an edit does to the record, and what an edit cannot change: said under its title. */
  readonly line: string
  /** The resource edited: what an edit of the record starts from (`editStartOf`). */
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
 * record's title, what keeping an edit does (`line`), a plain `<textarea>`
 * over the resource as it is written, pretty-printed, then Cancel and Keep
 * edit. The text leaves out every empty array and null that decoding puts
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
 * The text is seeded once, when the editor mounts. Its opener mounts it to
 * open it and unmounts it once it has closed.
 */
const ResourceEditor = ({
  title,
  line,
  resource,
  onEdit,
  onClosed,
}: ResourceEditorProps): JSX.Element => {
  const [open, setOpen] = useState(true)
  const [original] = useState(() => editableJsonOf(resource))
  const [seeded] = useState(() => prettyPrintResource(original))
  const [text, setText] = useState(seeded.text)
  const [error, setError] = useState<unknown>(null)
  const [warning, setWarning] = useState<ShortenedValuesEdited | null>(null)

  const handleKeep = (keepEditedShortenedValues: boolean): void => {
    const kept = tryKeep({
      original,
      substitutions: seeded.substitutions,
      text,
      keepEditedShortenedValues,
    })
    Either.match(kept, {
      onLeft: (refusal) => {
        const isWarning = refusal._tag === 'ShortenedValuesEdited'
        setWarning(isWarning ? refusal : null)
        setError(isWarning ? null : refusal)
      },
      onRight: (edit) => {
        if (!isSameResource(resource, edit)) onEdit(edit)
        setOpen(false)
      },
    })
  }

  return (
    <Dialog open={open} onClose={onClosed} title={EDIT_TITLE} className={styles['resource-editor']}>
      <div className={styles['resource-editor__heading']}>
        <h3 className={styles['resource-editor__title']}>{title}</h3>
        <p className={styles['resource-editor__line']}>{line}</p>
      </div>
      <textarea
        aria-label={RECORD_JSON_LABEL}
        className={styles['resource-editor__text']}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
        }}
        spellCheck={false}
        rows={20}
      />
      <ErrorBanner error={error} />
      {warning === null ? null : (
        <div className={styles['resource-editor__warning']} role="alert">
          <p className={styles['resource-editor__warning-message']}>{warning.message}</p>
          <div className={styles['resource-editor__buttons']}>
            <button
              type="button"
              className="button-2 outline"
              onClick={() => {
                setWarning(null)
              }}
            >
              {GO_BACK_LABEL}
            </button>
            <button
              type="button"
              className="button-2 outline"
              onClick={() => {
                handleKeep(true)
              }}
            >
              {KEEP_ANYWAY_LABEL}
            </button>
          </div>
        </div>
      )}
      <div className={styles['resource-editor__buttons']}>
        <button
          type="button"
          className="button-3 outline"
          onClick={() => {
            setOpen(false)
          }}
        >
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
  )
}

export { ResourceEditor }
export type { ResourceEditorProps }
