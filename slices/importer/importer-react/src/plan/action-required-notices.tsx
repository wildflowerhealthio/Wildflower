import type { BatchCopies } from '@wildflowerhealthio/importer-core/domain'
import { FileSetNote, FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import { Notice } from '@wildflowerhealthio/react-tundraish'
import type { JSX } from 'react'

import { formatRegistry } from '../registry.ts'
import styles from './action-required-notices.module.css'

/** What {@link ActionRequiredNotices} reads. */
interface ActionRequiredNoticesProps {
  /** The batch as read: each format's file sets' notes. */
  readonly batchCopies: BatchCopies
}

/**
 * Above the write bar, a warning `Notice` for each action-required note a
 * file set's decode left, titled by the file set as its section is: its
 * format, then its files. Nothing when there is none. A note says what to do
 * and holds nothing back: Import stays as it is.
 */
const ActionRequiredNotices = ({ batchCopies }: ActionRequiredNoticesProps): JSX.Element | null => {
  const notices = batchCopies.formats.flatMap(({ format, notes }) =>
    notes.flatMap(({ origin, notes: noted }) =>
      noted.filter(FileSetNote.is('ActionRequired')).map((note) => ({ format, origin, note }))
    )
  )
  return notices.length === 0 ? null : (
    <div className={styles['action-required-notices']}>
      {notices.map(({ format, origin, note }, index) => (
        <Notice
          // A set may be noted one thing twice, and a note never moves, so its place keys it.
          // oxlint-disable-next-line react/no-array-index-key -- see above
          key={index}
          tone="warning"
        >
          <span className={styles['action-required-notices__file-set']}>
            <span className={styles['action-required-notices__format']}>
              {formatRegistry[format].display.title}
            </span>{' '}
            <span className={styles['action-required-notices__files']}>
              {FormatDecode.titleOf(origin.pickedFiles)}
            </span>
          </span>
          {note.text}
        </Notice>
      ))}
    </div>
  )
}

export { ActionRequiredNotices }
export type { ActionRequiredNoticesProps }
