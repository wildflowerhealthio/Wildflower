import type { ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import type { FormatSettings } from '@wildflowerhealthio/importer-core/formats'
import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import type { DateTime } from 'effect'
import { type JSX, useId } from 'react'

import { formatRegistry } from '../../../registry.ts'
import { notePlaceOf } from '../../note-place.ts'
import type * as AutomaticChoiceSections from '../automatic-choice-sections.ts'
import { ResourceTypeGroup } from '../resource-type-group/resource-type-group.tsx'
import { FileSettings } from './file-settings.tsx'
import { RoutineNotes } from './routine-notes.tsx'
import { SetEveryRecordMenu } from './set-every-record-menu.tsx'
import styles from './file-set-section.module.css'

/** What {@link FileSetSection} shows and does. */
interface FileSetSectionProps {
  /** The file set it is of: its origin and format, its rows by resource type, the notes it says, and how many file sets its format brings. */
  readonly fileSet: AutomaticChoiceSections.FileSet
  /** Every format's settings as the reviewer last set them. */
  readonly settings: FormatSettings
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.DateTime
  /** The plan under review, which the existing-record picker shows a merge's differences in. */
  readonly plan: ImportPlan.Type
}

/**
 * One file set: the format's name over the files' names, one resource type
 * group per type of the records it brought that were decided automatically,
 * other than its people, each with a menu that sets every record of the
 * group at once (`SetEveryRecordMenu`), then each note said as a line, one
 * line each, its format's Settings, and last the notes said folded
 * (`RoutineNotes`), as `notePlaceOf` places them.
 */
const FileSetSection = ({ fileSet, settings, now, plan }: FileSetSectionProps): JSX.Element => {
  const { origin, format, rowsByResourceType, notes, formatFileSets } = fileSet
  const lineNotes = notes.filter((note) => notePlaceOf(note) === 'sectionLine')
  const foldedNotes = notes.filter((note) => notePlaceOf(note) === 'sectionFold')
  const headingDomId = useId()
  const filesDomId = useId()
  return (
    <section
      aria-labelledby={`${headingDomId} ${filesDomId}`}
      className={styles['file-set-section']}
    >
      <div className={styles['file-set-section__heading']}>
        <h3 id={headingDomId} className={styles['file-set-section__title']}>
          {formatRegistry[format].display.title}
        </h3>
        <span id={filesDomId} className={styles['file-set-section__files']}>
          {FormatDecode.titleOf(origin.pickedFiles)}
        </span>
      </div>
      {rowsByResourceType.map((rows) => (
        <ResourceTypeGroup
          key={rows.resourceType}
          rows={rows}
          menu={<SetEveryRecordMenu rows={rows} />}
          now={now}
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
      <FileSettings format={format} settings={settings} formatFileSets={formatFileSets} />
      {foldedNotes.length === 0 ? null : <RoutineNotes notes={foldedNotes} />}
    </section>
  )
}

export { FileSetSection }
export type { FileSetSectionProps }
