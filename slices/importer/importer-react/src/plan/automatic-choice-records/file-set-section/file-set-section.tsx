import type { RequestedSettings } from '@wildflowerhealthio/importer-core/domain'
import { type BatchAsRead, type ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import { FileSetNote } from '@wildflowerhealthio/importer-fundamentals'
import type { DateTime } from 'effect'
import { type JSX, useId } from 'react'

import { fileSetTitleOf } from '../../file-set-title.ts'
import type * as AutomaticChoiceSections from '../automatic-choice-sections.ts'
import { ResourceTypeGroup } from '../resource-type-group/resource-type-group.tsx'
import { FileSettings } from './file-settings.tsx'
import { RoutineNotes } from './routine-notes.tsx'
import { SetEveryRecordMenu } from './set-every-record-menu.tsx'
import styles from './file-set-section.module.css'

/** What {@link FileSetSection} shows and does. */
interface FileSetSectionProps {
  /** The file set it is of: the file set as placed, its rows by resource type, and the notes it says. */
  readonly fileSet: AutomaticChoiceSections.FileSet
  /** Each file set's settings as the reviewer last set them. */
  readonly requestedSettings: RequestedSettings.Type
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.DateTime
  /** The batch as read: the existing-record picker names a record's file by its file sets, and its Settings can set them, read or not, to its own. */
  readonly batch: Pick<BatchAsRead, 'fileSets'>
  /** The plan under review, which the existing-record picker shows a merge's differences in. */
  readonly plan: ImportPlan.Type
}

/**
 * One file set: the format's name over the files' names, one resource type
 * group per type of the records it brought that were decided automatically,
 * other than its people, each with a menu that sets every record of the
 * group at once (`SetEveryRecordMenu`), then each `AttentionNeeded` note as
 * a line, one line each, its Settings, and last its `Routine` notes
 * folded (`RoutineNotes`).
 */
const FileSetSection = ({
  fileSet,
  requestedSettings,
  now,
  batch,
  plan,
}: FileSetSectionProps): JSX.Element => {
  const { placed, rowsByResourceType, notesSaidInSection } = fileSet
  const { formatTitle, fileNames } = fileSetTitleOf(placed)
  const lineNotes = notesSaidInSection.filter(FileSetNote.is('AttentionNeeded'))
  const foldedNotes = notesSaidInSection.filter(FileSetNote.is('Routine'))
  const headingDomId = useId()
  const filesDomId = useId()
  return (
    <section
      aria-labelledby={`${headingDomId} ${filesDomId}`}
      className={styles['file-set-section']}
    >
      <div className={styles['file-set-section__heading']}>
        <h3 id={headingDomId} className={styles['file-set-section__title']}>
          {formatTitle}
        </h3>
        <span id={filesDomId} className={styles['file-set-section__files']}>
          {fileNames}
        </span>
      </div>
      {rowsByResourceType.map((rows) => (
        <ResourceTypeGroup
          key={rows.resourceType}
          rows={rows}
          menu={<SetEveryRecordMenu rows={rows} />}
          now={now}
          batch={batch}
          plan={plan}
        />
      ))}
      {lineNotes.length === 0 ? null : (
        <ul className={styles['file-set-section__notes']}>
          {lineNotes.map((note, index) => (
            // A decode may note one thing twice, and a note never moves, so its place keys it.
            // oxlint-disable-next-line react/no-array-index-key -- see above
            <li key={index}>{note.text}</li>
          ))}
        </ul>
      )}
      <FileSettings
        fileSet={placed}
        batchFileSets={batch.fileSets}
        requestedSettings={requestedSettings}
      />
      {foldedNotes.length === 0 ? null : <RoutineNotes notes={foldedNotes} />}
    </section>
  )
}

export { FileSetSection }
export type { FileSetSectionProps }
