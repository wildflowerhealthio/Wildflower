import type { FhirResourceWithId } from '@wildflowerhealthio/fhir-r4/resources'
import type {
  FileSetOrigin,
  ImportPlan,
  RecordChoice,
  RecordKey,
} from '@wildflowerhealthio/importer-core/domain'
import type { FormatKind, FormatSettings } from '@wildflowerhealthio/importer-core/formats'
import { FormatDecode } from '@wildflowerhealthio/importer-fundamentals'
import type { DateTime } from 'effect'
import { type JSX, useId } from 'react'

import { formatRegistry } from '../registry.ts'
import { FileSettings } from './file-settings.tsx'
import type * as PlanSections from './plan-sections.ts'
import { RecordGroup } from './record-group.tsx'
import styles from './file-section.module.css'

/** What {@link FileSection} shows and does. */
interface FileSectionProps {
  /** The file set it is of. */
  readonly origin: FileSetOrigin.Type
  /** The registered format that read it. */
  readonly format: FormatKind
  readonly groups: readonly PlanSections.Group[]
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
  readonly onChoose: (keys: Iterable<RecordKey.Type>, choice: RecordChoice.Type) => void
  /** Merge the record under `key` into `existing`, an existing record the reviewer picked. */
  readonly onChooseExisting: (key: RecordKey.Type, existing: FhirResourceWithId) => void
  readonly onReset: (keys: Iterable<RecordKey.Type>) => void
  readonly onApplySettings: <K extends FormatKind>(
    format: K,
    formatSettings: FormatSettings[K]
  ) => void
}

/**
 * One file set: the format's name over the files' names, one group per type
 * of the records it brought that were decided automatically, other than its
 * people, then what its decode noted, one line each, and its format's
 * Settings.
 */
const FileSection = ({
  origin,
  format,
  groups,
  notes,
  formatFileSets,
  settings,
  now,
  plan,
  onChoose,
  onChooseExisting,
  onReset,
  onApplySettings,
}: FileSectionProps): JSX.Element => {
  const headingDomId = useId()
  const filesDomId = useId()
  return (
    <section aria-labelledby={`${headingDomId} ${filesDomId}`} className={styles['file-section']}>
      <div className={styles['file-section__heading']}>
        <h3 id={headingDomId} className={styles['file-section__title']}>
          {formatRegistry[format].display.title}
        </h3>
        <span id={filesDomId} className={styles['file-section__files']}>
          {FormatDecode.titleOf(origin.pickedFiles)}
        </span>
      </div>
      {groups.map((group) => (
        <RecordGroup
          key={group.resourceType}
          group={group}
          sectionTag="FileSet"
          now={now}
          plan={plan}
          onChoose={onChoose}
          onChooseExisting={onChooseExisting}
          onReset={onReset}
        />
      ))}
      {notes.length === 0 ? null : (
        <ul className={styles['file-section__notes']}>
          {notes.map((note, index) => (
            // A decode may note one thing twice, and a note never moves, so its place keys it.
            // oxlint-disable-next-line react/no-array-index-key -- see above
            <li key={index}>{note}</li>
          ))}
        </ul>
      )}
      <FileSettings
        format={format}
        settings={settings}
        formatFileSets={formatFileSets}
        onApplySettings={onApplySettings}
      />
    </section>
  )
}

export { FileSection }
export type { FileSectionProps }
