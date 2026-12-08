import type { FileSetOrigin, ImportPlan } from '@wildflowerhealthio/importer-core/domain'
import type { FormatKind, FormatSettings } from '@wildflowerhealthio/importer-core/formats'
import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import type { DateTime } from 'effect'
import { type JSX, useId } from 'react'

import { formatRegistry } from '../../../registry.ts'
import { ResourceTypeGroup } from '../resource-type-group/resource-type-group.tsx'
import type * as ResourceTypeRows from '../resource-type-group/resource-type-rows.ts'
import { FileSettings } from './file-settings.tsx'
import { SetEveryRecordMenu } from './set-every-record-menu.tsx'
import styles from './file-set-section.module.css'

/** What {@link FileSetSection} shows and does. */
interface FileSetSectionProps {
  /** The file set it is of. */
  readonly origin: FileSetOrigin.Type
  /** The registered format that read it. */
  readonly format: FormatKind
  /** Its rows by resource type, each shown as a group. */
  readonly rowsByResourceType: readonly ResourceTypeRows.Type[]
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
 * One file set: the format's name over the files' names, one resource type
 * group per type of the records it brought that were decided automatically,
 * other than its people, each with a menu that sets every record of the
 * group at once (`SetEveryRecordMenu`), then what its decode noted, one line
 * each, and its format's Settings.
 */
const FileSetSection = ({
  origin,
  format,
  rowsByResourceType,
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
      {rowsByResourceType.map((rows) => (
        <ResourceTypeGroup
          key={rows.resourceType}
          rows={rows}
          menu={<SetEveryRecordMenu rows={rows} />}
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
