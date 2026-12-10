import type { BatchCopies } from '@wildflowerhealthio/importer-core/domain'
import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import { Notice } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { actionRequiredNotesOf } from './action-required-notes.ts'
import { fileSetTitleOf } from './file-set-title.ts'
import styles from './action-required-notices.module.css'

/** What {@link ActionRequiredNotices} reads. */
interface ActionRequiredNoticesProps {
  /** The batch as read: each format's file sets' notes. */
  readonly batchCopies: BatchCopies
}

/**
 * Above the write bar, a warning `Notice` for each distinct action-required
 * note of the batch (`actionRequiredNotesOf`): the note, then under it a list
 * of every file set that carries it, each titled as its section is
 * (`fileSetTitleOf`): its format, then its files. Nothing when there is none. A note says what to do
 * and holds nothing back: Import stays as it is.
 */
const ActionRequiredNotices = ({ batchCopies }: ActionRequiredNoticesProps): JSX.Element | null => {
  const notes = actionRequiredNotesOf(batchCopies)
  return notes.length === 0 ? null : (
    <div className={styles['action-required-notices']}>
      {notes.map(({ note, fileSets }, index) => (
        <Notice
          // The notes are distinct and keep their order, so a note's place keys it.
          // oxlint-disable-next-line react/no-array-index-key -- see above
          key={index}
          tone="warning"
          details={
            <ul className={styles['action-required-notices__file-sets']}>
              {fileSets.map(({ format, origin }) => {
                const { formatTitle, fileNames } = fileSetTitleOf(origin)
                return (
                  <li key={FormatDecode.makeId(format, origin.pickedFiles)}>
                    <span className={styles['action-required-notices__format']}>{formatTitle}</span>{' '}
                    <span className={styles['action-required-notices__files']}>{fileNames}</span>
                  </li>
                )
              })}
            </ul>
          }
        >
          {note.text}
        </Notice>
      ))}
    </div>
  )
}

export { ActionRequiredNotices }
export type { ActionRequiredNoticesProps }
