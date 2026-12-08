import type { FileSetOrigin, ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import type { FormatKind, FormatSettings } from '@wildflowerhealthio/importer-core/formats'
import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import type { DateTime } from 'effect'
import { type JSX, useId } from 'react'

import { formatRegistry } from '../../../registry.ts'
import type * as AutomaticChoiceRecordsContent from '../automatic-choice-records-content.ts'
import { ResourceTypeGroup } from '../resource-type-group/resource-type-group.tsx'
import { FileSettings } from './file-settings.tsx'
import styles from './file-set-section.module.css'

/** What {@link FileSetSection} shows and does. */
interface FileSetSectionProps {
  /** The file set it is of. */
  readonly origin: FileSetOrigin.Type
  /** The registered format that read it. */
  readonly format: FormatKind
  readonly groups: readonly AutomaticChoiceRecordsContent.Group[]
  /** What the set's decode noted. */
  readonly notes: readonly string[]
  /** How many file sets of its format the import holds. */
  readonly formatFileSets: number
  /** Every format's settings as the reviewer last set them. */
  readonly settings: FormatSettings
  /** The instant a person's name in use is judged at. */
  readonly now: DateTime.DateTime
  /** The plan under review, which the existing-record picker shows a merge's differences in. */
  readonly plan: ImportPlan.Type
}

/**
 * One file set: the format's name over the files' names, one group per type
 * of the records it brought that were decided automatically, other than its
 * people, then what its decode noted, one line each, and its format's
 * Settings.
 */
const FileSetSection = ({
  origin,
  format,
  groups,
  notes,
  formatFileSets,
  settings,
  now,
  plan,
}: FileSetSectionProps): JSX.Element => {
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
      {groups.map((group) => (
        <ResourceTypeGroup
          key={group.resourceType}
          group={group}
          sectionTag="FileSet"
          now={now}
          plan={plan}
        />
      ))}
      {notes.length === 0 ? null : (
        <ul className={styles['file-set-section__notes']}>
          {notes.map((note, index) => (
            // A decode may note one thing twice, and a note never moves, so its place keys it.
            // oxlint-disable-next-line react/no-array-index-key -- see above
            <li key={index}>{note}</li>
          ))}
        </ul>
      )}
      <FileSettings format={format} settings={settings} formatFileSets={formatFileSets} />
    </section>
  )
}

export { FileSetSection }
export type { FileSetSectionProps }
